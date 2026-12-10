import bcrypt from 'bcrypt';
import mongoose, { type ClientSession, Types } from 'mongoose';
import { env } from '../../config/env.js';
import { isValidIstDateString, timeToMinutes } from '../../utils/date.js';
import { TryError } from '../../utils/error.js';
import {
  buildPaginationMeta,
  getPagination,
  paginationQuerySchema,
} from '../../utils/pagination.js';
import { normalizePhone } from '../../utils/phone.js';
import * as AuditService from '../audit/audit.service.js';
import { StaffLeaveModel } from './leave.model.js';
import { StaffModel } from './staff.model.js';
import {
  LOCKOUT_DURATION_MS,
  MAX_FAILED_LOGIN_ATTEMPTS,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  type AuditRequestContext,
  type CreateLeaveInput,
  type CreateStaffInput,
  type DoctorLimitedView,
  type DoctorProfile,
  type ListLeavesFilters,
  type ListStaffFilters,
  type StaffActor,
  type StaffAuthRecord,
  type StaffDocumentFields,
  type StaffFullView,
  type StaffLeaveDocumentFields,
  type StaffLeaveListResult,
  type StaffLeaveView,
  type StaffListResult,
  type StaffRole,
  type StaffShift,
  type UpdateStaffInput,
} from './staff.types.js';

const DOCTOR_PROFILE_ELIGIBLE_ROLES: ReadonlySet<StaffRole> = new Set(['DOCTOR', 'ADMIN', 'OWNER']);

function parseObjectId(id: string, label: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) {
    throw TryError(`Invalid ${label}`, 400, 'INVALID_ID');
  }
  return new Types.ObjectId(id);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function assertPasswordStrength(password: string): void {
  if (password.length < PASSWORD_MIN_LENGTH) {
    throw TryError(
      `Password must be at least ${PASSWORD_MIN_LENGTH} characters`,
      400,
      'WEAK_PASSWORD',
    );
  }
  if (
    password.length > PASSWORD_MAX_LENGTH ||
    Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_LENGTH
  ) {
    throw TryError(
      `Password must be at most ${PASSWORD_MAX_LENGTH} characters`,
      400,
      'PASSWORD_TOO_LONG',
    );
  }
}

function nextSessionsValidAfter(current?: Date | null): Date {
  const nowMs = Date.now();
  const minNextMs = current ? current.getTime() + 1 : nowMs;
  return new Date(Math.max(nowMs, minNextMs));
}

function assertCanManageStaff(actorRole: StaffRole): void {
  if (actorRole !== 'OWNER' && actorRole !== 'ADMIN') {
    throw TryError('Insufficient permissions to manage staff', 403, 'FORBIDDEN');
  }
}

function assertCanManageRole(actorRole: StaffRole, targetRole: StaffRole): void {
  assertCanManageStaff(actorRole);
  if (actorRole === 'ADMIN' && (targetRole === 'OWNER' || targetRole === 'ADMIN')) {
    throw TryError('Only an owner can manage OWNER or ADMIN accounts', 403, 'FORBIDDEN');
  }
}

function normalizeDoctorProfile(
  role: StaffRole,
  doctorProfile: DoctorProfile | null | undefined,
): DoctorProfile | null {
  if (!doctorProfile) {
    if (role === 'DOCTOR') {
      throw TryError('doctorProfile is required for DOCTOR role', 400, 'DOCTOR_PROFILE_REQUIRED');
    }
    return null;
  }

  if (!DOCTOR_PROFILE_ELIGIBLE_ROLES.has(role)) {
    throw TryError(
      'doctorProfile is only allowed for DOCTOR, ADMIN, or OWNER roles',
      400,
      'DOCTOR_PROFILE_FORBIDDEN',
    );
  }

  const specialization = doctorProfile.specialization.trim();
  if (!specialization) {
    throw TryError('doctorProfile.specialization is required', 400, 'VALIDATION_ERROR');
  }

  if (
    !Number.isInteger(doctorProfile.slotDurationMinutes) ||
    doctorProfile.slotDurationMinutes < 5 ||
    doctorProfile.slotDurationMinutes > 120
  ) {
    throw TryError(
      'doctorProfile.slotDurationMinutes must be an integer between 5 and 120',
      400,
      'VALIDATION_ERROR',
    );
  }

  if (
    doctorProfile.consultationFeePaise !== undefined &&
    (!Number.isInteger(doctorProfile.consultationFeePaise) ||
      doctorProfile.consultationFeePaise < 0)
  ) {
    throw TryError(
      'doctorProfile.consultationFeePaise must be a non-negative integer',
      400,
      'VALIDATION_ERROR',
    );
  }

  return {
    specialization,
    ...(doctorProfile.qualification !== undefined
      ? { qualification: doctorProfile.qualification.trim() }
      : {}),
    ...(doctorProfile.registrationNumber !== undefined
      ? { registrationNumber: doctorProfile.registrationNumber.trim() }
      : {}),
    slotDurationMinutes: doctorProfile.slotDurationMinutes,
    ...(doctorProfile.consultationFeePaise !== undefined
      ? { consultationFeePaise: doctorProfile.consultationFeePaise }
      : {}),
  };
}

function validateAndNormalizeShifts(shifts: StaffShift[]): StaffShift[] {
  const normalized = shifts.map((shift) => {
    if (!Number.isInteger(shift.dayOfWeek) || shift.dayOfWeek < 0 || shift.dayOfWeek > 6) {
      throw TryError('Shift dayOfWeek must be an integer from 0 to 6', 400, 'INVALID_SHIFT_DAY');
    }

    const startMinutes = timeToMinutes(shift.startTime);
    const endMinutes = timeToMinutes(shift.endTime);

    if (endMinutes <= startMinutes) {
      throw TryError('Shift endTime must be after startTime', 400, 'INVALID_SHIFT_TIME');
    }

    return {
      dayOfWeek: shift.dayOfWeek,
      startTime: shift.startTime,
      endTime: shift.endTime,
      startMinutes,
      endMinutes,
    };
  });

  const byDay = new Map<number, Array<{ startMinutes: number; endMinutes: number }>>();

  for (const item of normalized) {
    const existing = byDay.get(item.dayOfWeek) ?? [];
    existing.push({ startMinutes: item.startMinutes, endMinutes: item.endMinutes });
    byDay.set(item.dayOfWeek, existing);
  }

  for (const dayShifts of byDay.values()) {
    dayShifts.sort((a, b) => a.startMinutes - b.startMinutes);
    for (let i = 1; i < dayShifts.length; i += 1) {
      const prev = dayShifts[i - 1]!;
      const curr = dayShifts[i]!;
      if (prev.endMinutes > curr.startMinutes) {
        throw TryError('Shifts cannot overlap within the same day', 400, 'SHIFT_OVERLAP');
      }
    }
  }

  return normalized.map(({ dayOfWeek, startTime, endTime }) => ({
    dayOfWeek,
    startTime,
    endTime,
  }));
}

function toDoctorProfilePlain(profile: DoctorProfile | null | undefined): DoctorProfile | null {
  if (!profile) {
    return null;
  }
  return {
    specialization: profile.specialization,
    ...(profile.qualification !== undefined ? { qualification: profile.qualification } : {}),
    ...(profile.registrationNumber !== undefined
      ? { registrationNumber: profile.registrationNumber }
      : {}),
    slotDurationMinutes: profile.slotDurationMinutes,
    ...(profile.consultationFeePaise !== undefined
      ? { consultationFeePaise: profile.consultationFeePaise }
      : {}),
  };
}

function toShiftsPlain(shifts: StaffShift[] | undefined): StaffShift[] {
  if (!shifts) {
    return [];
  }
  return shifts.map((shift) => ({
    dayOfWeek: shift.dayOfWeek,
    startTime: shift.startTime,
    endTime: shift.endTime,
  }));
}

function toStaffFullView(
  doc: StaffDocumentFields & { _id: Types.ObjectId },
): StaffFullView {
  return {
    id: doc._id.toString(),
    fullName: doc.fullName,
    email: doc.email,
    phone: doc.phone,
    mustChangePassword: doc.mustChangePassword,
    role: doc.role,
    isActive: doc.isActive,
    lastLoginAt: doc.lastLoginAt ?? null,
    sessionsValidAfter: doc.sessionsValidAfter,
    doctorProfile: toDoctorProfilePlain(doc.doctorProfile),
    shifts: toShiftsPlain(doc.shifts),
    createdBy: doc.createdBy ? doc.createdBy.toString() : null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function toDoctorLimitedView(
  doc: StaffDocumentFields & { _id: Types.ObjectId },
): DoctorLimitedView {
  return {
    id: doc._id.toString(),
    fullName: doc.fullName,
    specialization: doc.doctorProfile?.specialization ?? '',
    shifts: toShiftsPlain(doc.shifts),
  };
}

function toStaffLeaveView(
  doc: StaffLeaveDocumentFields & { _id: Types.ObjectId },
): StaffLeaveView {
  return {
    id: doc._id.toString(),
    staffId: doc.staffId.toString(),
    startDate: doc.startDate,
    endDate: doc.endDate,
    startTime: doc.startTime ?? null,
    endTime: doc.endTime ?? null,
    ...(doc.reason !== undefined ? { reason: doc.reason } : {}),
    status: doc.status,
    createdBy: doc.createdBy.toString(),
    cancelledBy: doc.cancelledBy ? doc.cancelledBy.toString() : null,
    cancelledAt: doc.cancelledAt ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function mapMongoDuplicateError(err: unknown): never {
  if (typeof err === 'object' && err !== null && 'code' in err && (err as { code?: number }).code === 11000) {
    const keyPattern = (err as { keyPattern?: Record<string, unknown> }).keyPattern;
    if (keyPattern && 'email' in keyPattern) {
      throw TryError('Email already in use', 409, 'DUPLICATE_EMAIL');
    }
    if (keyPattern && 'phone' in keyPattern) {
      throw TryError('Phone number already in use', 409, 'DUPLICATE_PHONE');
    }
    throw TryError('Duplicate staff record', 409, 'CONFLICT');
  }
  throw err;
}

async function assertNotLastOwner(
  target: StaffDocumentFields & { _id: Types.ObjectId },
  action: 'demote' | 'deactivate' | 'delete',
  session: ClientSession,
): Promise<void> {
  if (target.role !== 'OWNER') {
    return;
  }

  // Write-lock another surviving OWNER inside the transaction to prevent concurrent write skew.
  if (action === 'demote' || action === 'delete') {
    const otherOwner = await StaffModel.findOneAndUpdate(
      {
        _id: { $ne: target._id },
        role: 'OWNER',
        deletedAt: null,
      },
      { $inc: { concurrencyVersion: 1 } },
      { session, returnDocument: 'after' },
    );
    if (!otherOwner) {
      throw TryError(`Cannot ${action} the last owner`, 409, 'LAST_OWNER_PROTECTED');
    }
  }

  if (target.isActive) {
    const otherActiveOwner = await StaffModel.findOneAndUpdate(
      {
        _id: { $ne: target._id },
        role: 'OWNER',
        isActive: true,
        deletedAt: null,
      },
      { $inc: { concurrencyVersion: 1 } },
      { session, returnDocument: 'after' },
    );
    if (!otherActiveOwner) {
      throw TryError(`Cannot ${action} the last active owner`, 409, 'LAST_OWNER_PROTECTED');
    }
  }
}

async function runInTransaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  }
  catch (err: unknown)
  {
    mapMongoDuplicateError(err);
  }
  finally
  {
    await session.endSession();
  }
}

/**
 * Idempotently seeds the initial OWNER account and records OWNER_SEEDED inside a transaction.
 * If an active OWNER already exists, returns { seeded: false } without modifying data.
 */
export async function seedInitialOwner(input: {
  fullName: string;
  email: string;
  phone: string;
  temporaryPassword: string;
}): Promise<{ seeded: boolean; owner: StaffFullView }> {
  assertPasswordStrength(input.temporaryPassword);
  const email = input.email.trim().toLowerCase();
  const phone = normalizePhone(input.phone);
  const passwordHash = await bcrypt.hash(input.temporaryPassword, env.BCRYPT_SALT_ROUNDS);

  return runInTransaction(async (session) => {
    const existingOwner = await StaffModel.findOne({
      role: 'OWNER',
      isActive: true,
      deletedAt: null,
    })
      .session(session)
      .lean();

    if (existingOwner) {
      return {
        seeded: false,
        owner: toStaffFullView(existingOwner),
      };
    }

    const [created] = await StaffModel.create(
      [
        {
          fullName: input.fullName.trim(),
          email,
          phone,
          passwordHash,
          mustChangePassword: true,
          role: 'OWNER',
          isActive: true,
          sessionsValidAfter: new Date(),
          doctorProfile: null,
          shifts: [],
          createdBy: null,
          deletedAt: null,
        },
      ],
      { session },
    );

    if (!created) {
      throw TryError('Failed to seed initial owner', 500, 'STAFF_CREATE_FAILED');
    }

    await AuditService.record({
      actorId: created._id,
      actorRole: 'OWNER',
      action: 'OWNER_SEEDED',
      resource: 'staff',
      resourceId: created._id.toString(),
      metadata: {
        role: 'OWNER',
        email: created.email,
      },
      session,
    });

    return {
      seeded: true,
      owner: toStaffFullView(created),
    };
  });
}

/**
 * Creates a new staff member with an admin-provided temporary password inside a transaction.
 */
export async function create(
  input: CreateStaffInput,
  actor: StaffActor | null,
): Promise<StaffFullView> {
  if (actor) {
    assertCanManageRole(actor.role, input.role);
  }

  assertPasswordStrength(input.temporaryPassword);
  const email = input.email.trim().toLowerCase();
  const phone = normalizePhone(input.phone);
  const doctorProfile = normalizeDoctorProfile(input.role, input.doctorProfile);
  const shifts = validateAndNormalizeShifts(input.shifts ?? []);
  const passwordHash = await bcrypt.hash(input.temporaryPassword, env.BCRYPT_SALT_ROUNDS);
  const actorObjectId = actor ? parseObjectId(actor.id, 'actorId') : null;

  return runInTransaction(async (session) => {
    const [created] = await StaffModel.create(
      [
        {
          fullName: input.fullName.trim(),
          email,
          phone,
          passwordHash,
          mustChangePassword: true,
          role: input.role,
          isActive: true,
          sessionsValidAfter: new Date(),
          doctorProfile,
          shifts,
          createdBy: actorObjectId,
          deletedAt: null,
        },
      ],
      { session },
    );

    if (!created) {
      throw TryError('Failed to create staff member', 500, 'STAFF_CREATE_FAILED');
    }

    await AuditService.record({
      actorId: actorObjectId,
      actorRole: actor?.role ?? null,
      action: 'STAFF_CREATED',
      resource: 'staff',
      resourceId: created._id.toString(),
      ip: actor?.ip ?? null,
      userAgent: actor?.userAgent ?? null,
      metadata: {
        role: created.role,
        email: created.email,
      },
      session,
    });

    return toStaffFullView(created);
  });
}

/**
 * Updates a staff member's profile, role, active state, or shifts inside a transaction.
 */
export async function update(
  staffId: string,
  input: UpdateStaffInput,
  actor: StaffActor,
): Promise<StaffFullView> {
  assertCanManageStaff(actor.role);
  const targetId = parseObjectId(staffId, 'staffId');
  const actorObjectId = parseObjectId(actor.id, 'actorId');

  const normalizedEmail = input.email !== undefined ? input.email.trim().toLowerCase() : undefined;
  const normalizedPhone = input.phone !== undefined ? normalizePhone(input.phone) : undefined;
  const normalizedShifts =
    input.shifts !== undefined ? validateAndNormalizeShifts(input.shifts) : undefined;

  return runInTransaction(async (session) => {
    const existing = await StaffModel.findOne({ _id: targetId, deletedAt: null }).session(session);
    if (!existing) {
      throw TryError('Staff member not found', 404, 'STAFF_NOT_FOUND');
    }

    assertCanManageRole(actor.role, existing.role);
    if (input.role !== undefined) {
      assertCanManageRole(actor.role, input.role);
    }

    const previousRole = existing.role;
    const previousActive = existing.isActive;
    const effectiveRole = input.role ?? existing.role;
    const roleChanged = input.role !== undefined && input.role !== previousRole;
    const activeChanged = input.isActive !== undefined && input.isActive !== previousActive;

    if (roleChanged && previousRole === 'OWNER' && effectiveRole !== 'OWNER') {
      await assertNotLastOwner(existing, 'demote', session);
    }
    if (activeChanged && input.isActive === false) {
      await assertNotLastOwner(existing, 'deactivate', session);
    }

    const nextDoctorProfileInput =
      input.doctorProfile === undefined
        ? toDoctorProfilePlain(existing.doctorProfile)
        : input.doctorProfile;
    const normalizedDoctorProfile = normalizeDoctorProfile(effectiveRole, nextDoctorProfileInput);

    if (input.fullName !== undefined) {
      existing.fullName = input.fullName.trim();
    }
    if (normalizedEmail !== undefined) {
      existing.email = normalizedEmail;
    }
    if (normalizedPhone !== undefined) {
      existing.phone = normalizedPhone;
    }
    if (input.role !== undefined) {
      existing.role = input.role;
    }
    if (input.isActive !== undefined) {
      existing.isActive = input.isActive;
    }
    existing.doctorProfile = normalizedDoctorProfile;
    if (normalizedShifts !== undefined) {
      existing.shifts = normalizedShifts;
    }

    if (roleChanged || (activeChanged && !existing.isActive)) {
      existing.sessionsValidAfter = nextSessionsValidAfter(existing.sessionsValidAfter);
    }

    await existing.save({ session });

    if (roleChanged) {
      await AuditService.record({
        actorId: actorObjectId,
        actorRole: actor.role,
        action: 'STAFF_ROLE_CHANGED',
        resource: 'staff',
        resourceId: existing._id.toString(),
        ip: actor.ip ?? null,
        userAgent: actor.userAgent ?? null,
        metadata: {
          previousRole,
          newRole: existing.role,
        },
        session,
      });
    }

    if (activeChanged) {
      await AuditService.record({
        actorId: actorObjectId,
        actorRole: actor.role,
        action: existing.isActive ? 'STAFF_ACTIVATED' : 'STAFF_DEACTIVATED',
        resource: 'staff',
        resourceId: existing._id.toString(),
        ip: actor.ip ?? null,
        userAgent: actor.userAgent ?? null,
        metadata: {
          isActive: existing.isActive,
        },
        session,
      });
    }

    if (!roleChanged && !activeChanged) {
      await AuditService.record({
        actorId: actorObjectId,
        actorRole: actor.role,
        action: 'STAFF_UPDATED',
        resource: 'staff',
        resourceId: existing._id.toString(),
        ip: actor.ip ?? null,
        userAgent: actor.userAgent ?? null,
        metadata: {
          updatedFields: Object.keys(input),
        },
        session,
      });
    }

    return toStaffFullView(existing);
  });
}

/**
 * Updates a staff member's weekly shifts inside a transaction.
 */
export async function updateShifts(
  staffId: string,
  shifts: StaffShift[],
  actor: StaffActor,
): Promise<StaffFullView> {
  return update(staffId, { shifts }, actor);
}

/**
 * Retrieves a single staff member with role-based visibility and field projection.
 */
export async function getById(
  staffId: string,
  actorRole: StaffRole,
): Promise<StaffFullView | DoctorLimitedView> {
  const targetId = parseObjectId(staffId, 'staffId');

  if (actorRole === 'OWNER' || actorRole === 'ADMIN') {
    const doc = await StaffModel.findOne({ _id: targetId, deletedAt: null }).lean();
    if (!doc) {
      throw TryError('Staff member not found', 404, 'STAFF_NOT_FOUND');
    }
    return toStaffFullView(doc);
  }

  if (actorRole === 'RECEPTIONIST' || actorRole === 'TELECALLER' || actorRole === 'DOCTOR') {
    const doc = await StaffModel.findOne({
      _id: targetId,
      deletedAt: null,
      isActive: true,
      doctorProfile: { $ne: null },
    })
      .select('fullName doctorProfile.specialization shifts')
      .lean();

    if (!doc) {
      throw TryError('Doctor not found', 404, 'STAFF_NOT_FOUND');
    }
    return toDoctorLimitedView(doc);
  }

  throw TryError('Insufficient permissions to view staff', 403, 'FORBIDDEN');
}

/**
 * Lists staff with role-based filtering and field projection.
 */
export async function list(
  filters: ListStaffFilters,
  actorRole: StaffRole,
): Promise<StaffListResult> {
  if (
    actorRole !== 'OWNER' &&
    actorRole !== 'ADMIN' &&
    actorRole !== 'RECEPTIONIST' &&
    actorRole !== 'TELECALLER' &&
    actorRole !== 'DOCTOR'
  ) {
    throw TryError('Insufficient permissions to list staff', 403, 'FORBIDDEN');
  }

  const parsedPagination = paginationQuerySchema.parse({
    page: filters.page,
    limit: filters.limit,
  });
  const { page, limit, skip } = getPagination(parsedPagination);

  const queryFilter: Record<string, unknown> = { deletedAt: null };

  if (filters.search) {
    const pattern = new RegExp(escapeRegex(filters.search.trim()), 'i');
    if (actorRole === 'OWNER' || actorRole === 'ADMIN') {
      queryFilter['$or'] = [
        { fullName: pattern },
        { email: pattern },
        { phone: pattern },
      ];
    }
    else
    {
      queryFilter['$or'] = [
        { fullName: pattern },
        { 'doctorProfile.specialization': pattern },
      ];
    }
  }

  if (actorRole === 'OWNER' || actorRole === 'ADMIN') {
    if (filters.role !== undefined) {
      queryFilter['role'] = filters.role;
    }
    if (filters.isActive !== undefined) {
      queryFilter['isActive'] = filters.isActive;
    }
    if (filters.isDoctor === true) {
      queryFilter['doctorProfile'] = { $ne: null };
    }
    else if (filters.isDoctor === false)
    {
      queryFilter['doctorProfile'] = null;
    }

    const [docs, total] = await Promise.all([
      StaffModel.find(queryFilter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      StaffModel.countDocuments(queryFilter),
    ]);

    return {
      items: docs.map(toStaffFullView),
      meta: buildPaginationMeta(total, page, limit),
    };
  }

  // RECEPTIONIST and TELECALLER only receive active practicing doctors with limited fields.
  queryFilter['isActive'] = true;
  queryFilter['doctorProfile'] = { $ne: null };

  const [docs, total] = await Promise.all([
    StaffModel.find(queryFilter)
      .select('fullName doctorProfile.specialization shifts')
      .sort({ fullName: 1, _id: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    StaffModel.countDocuments(queryFilter),
  ]);

  return {
    items: docs.map(toDoctorLimitedView),
    meta: buildPaginationMeta(total, page, limit),
  };
}

/**
 * Soft-deletes a staff member inside a transaction and invalidates active sessions.
 */
export async function softDelete(
  staffId: string,
  actor: StaffActor,
): Promise<void> {
  assertCanManageStaff(actor.role);
  const targetId = parseObjectId(staffId, 'staffId');
  const actorObjectId = parseObjectId(actor.id, 'actorId');

  if (targetId.equals(actorObjectId)) {
    throw TryError('Cannot delete your own account', 400, 'SELF_DELETE_FORBIDDEN');
  }

  await runInTransaction(async (session) => {
    const target = await StaffModel.findOne({ _id: targetId, deletedAt: null }).session(session);
    if (!target) {
      throw TryError('Staff member not found', 404, 'STAFF_NOT_FOUND');
    }

    assertCanManageRole(actor.role, target.role);
    await assertNotLastOwner(target, 'delete', session);

    const now = new Date();
    target.deletedAt = now;
    target.isActive = false;
    target.sessionsValidAfter = nextSessionsValidAfter(target.sessionsValidAfter);
    await target.save({ session });

    await AuditService.record({
      actorId: actorObjectId,
      actorRole: actor.role,
      action: 'STAFF_DELETED',
      resource: 'staff',
      resourceId: target._id.toString(),
      ip: actor.ip ?? null,
      userAgent: actor.userAgent ?? null,
      metadata: {
        role: target.role,
        email: target.email,
      },
      session,
    });
  });
}

/**
 * Admin-initiated password reset: sets a temporary password, marks mustChangePassword, and invalidates sessions.
 */
export async function adminResetPassword(
  staffId: string,
  newTemporaryPassword: string,
  actor: StaffActor,
): Promise<StaffFullView> {
  assertCanManageStaff(actor.role);
  assertPasswordStrength(newTemporaryPassword);
  const targetId = parseObjectId(staffId, 'staffId');
  const actorObjectId = parseObjectId(actor.id, 'actorId');
  const passwordHash = await bcrypt.hash(newTemporaryPassword, env.BCRYPT_SALT_ROUNDS);

  return runInTransaction(async (session) => {
    const target = await StaffModel.findOne({ _id: targetId, deletedAt: null }).session(session);
    if (!target) {
      throw TryError('Staff member not found', 404, 'STAFF_NOT_FOUND');
    }

    assertCanManageRole(actor.role, target.role);

    target.passwordHash = passwordHash;
    target.mustChangePassword = true;
    target.sessionsValidAfter = nextSessionsValidAfter(target.sessionsValidAfter);
    target.failedLoginAttempts = 0;
    target.lockUntil = null;
    await target.save({ session });

    await AuditService.record({
      actorId: actorObjectId,
      actorRole: actor.role,
      action: 'STAFF_PASSWORD_RESET',
      resource: 'staff',
      resourceId: target._id.toString(),
      ip: actor.ip ?? null,
      userAgent: actor.userAgent ?? null,
      metadata: {
        role: target.role,
      },
      session,
    });

    return toStaffFullView(target);
  });
}

function getLeaveIntervalBounds(leave: {
  startDate: string;
  endDate: string;
  startTime?: string | null;
  endTime?: string | null;
}): { start: string; end: string } {
  return {
    start: `${leave.startDate}T${leave.startTime ?? '00:00'}`,
    end: `${leave.endDate}T${leave.endTime ?? '24:00'}`,
  };
}

function validateLeaveInput(input: CreateLeaveInput): {
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
} {
  const startDate = input.startDate.trim();
  const endDate = input.endDate.trim();

  if (!isValidIstDateString(startDate) || !isValidIstDateString(endDate)) {
    throw TryError('Invalid leave date format, expected YYYY-MM-DD', 400, 'INVALID_DATE');
  }
  if (endDate < startDate) {
    throw TryError('Leave endDate cannot be before startDate', 400, 'INVALID_DATE_RANGE');
  }

  const startTime = input.startTime ? input.startTime.trim() : null;
  const endTime = input.endTime ? input.endTime.trim() : null;

  if ((startTime !== null && endTime === null) || (startTime === null && endTime !== null)) {
    throw TryError('Both startTime and endTime are required for partial-day leave', 400, 'INVALID_LEAVE_TIME');
  }

  if (startTime !== null && endTime !== null) {
    const startMinutes = timeToMinutes(startTime);
    const endMinutes = timeToMinutes(endTime);
    if (startDate === endDate && endMinutes <= startMinutes) {
      throw TryError('Leave endTime must be after startTime', 400, 'INVALID_LEAVE_TIME');
    }
  }

  return { startDate, endDate, startTime, endTime };
}

/**
 * Creates an immediately APPROVED staff leave using IST YYYY-MM-DD strings and optional HH:mm times.
 */
export async function createLeave(
  input: CreateLeaveInput,
  actor: StaffActor,
): Promise<StaffLeaveView> {
  assertCanManageStaff(actor.role);
  const staffObjectId = parseObjectId(input.staffId, 'staffId');
  const actorObjectId = parseObjectId(actor.id, 'actorId');
  const { startDate, endDate, startTime, endTime } = validateLeaveInput(input);
  const candidateBounds = getLeaveIntervalBounds({ startDate, endDate, startTime, endTime });

  return runInTransaction(async (session) => {
    const targetStaff = await StaffModel.findOne({ _id: staffObjectId, deletedAt: null }).session(session);
    if (!targetStaff) {
      throw TryError('Staff member not found', 404, 'STAFF_NOT_FOUND');
    }
    if (!targetStaff.isActive) {
      throw TryError('Cannot create leave for an inactive staff member', 400, 'STAFF_INACTIVE');
    }

    assertCanManageRole(actor.role, targetStaff.role);

    const potentiallyOverlapping = await StaffLeaveModel.find({
      staffId: staffObjectId,
      status: 'APPROVED',
      startDate: { $lte: endDate },
      endDate: { $gte: startDate },
    }).session(session);

    for (const existing of potentiallyOverlapping) {
      const existingBounds = getLeaveIntervalBounds(existing);
      if (candidateBounds.start < existingBounds.end && existingBounds.start < candidateBounds.end) {
        throw TryError('Leave overlaps with an existing approved leave', 409, 'LEAVE_OVERLAP');
      }
    }

    const [created] = await StaffLeaveModel.create(
      [
        {
          staffId: staffObjectId,
          startDate,
          endDate,
          startTime,
          endTime,
          ...(input.reason !== undefined ? { reason: input.reason.trim() } : {}),
          status: 'APPROVED',
          createdBy: actorObjectId,
        },
      ],
      { session },
    );

    if (!created) {
      throw TryError('Failed to create leave', 500, 'LEAVE_CREATE_FAILED');
    }

    await AuditService.record({
      actorId: actorObjectId,
      actorRole: actor.role,
      action: 'LEAVE_CREATED',
      resource: 'leaves',
      resourceId: created._id.toString(),
      ip: actor.ip ?? null,
      userAgent: actor.userAgent ?? null,
      metadata: {
        staffId: staffObjectId.toString(),
        startDate,
        endDate,
        startTime,
        endTime,
      },
      session,
    });

    return toStaffLeaveView(created);
  });
}

/**
 * Cancels an existing approved leave inside a transaction.
 */
export async function cancelLeave(
  leaveId: string,
  actor: StaffActor,
): Promise<StaffLeaveView> {
  assertCanManageStaff(actor.role);
  const leaveObjectId = parseObjectId(leaveId, 'leaveId');
  const actorObjectId = parseObjectId(actor.id, 'actorId');

  return runInTransaction(async (session) => {
    const leave = await StaffLeaveModel.findById(leaveObjectId).session(session);
    if (!leave) {
      throw TryError('Leave not found', 404, 'LEAVE_NOT_FOUND');
    }

    const targetStaff = await StaffModel.findOne({ _id: leave.staffId, deletedAt: null }).session(session);
    if (targetStaff) {
      assertCanManageRole(actor.role, targetStaff.role);
    }

    if (leave.status === 'CANCELLED') {
      throw TryError('Leave is already cancelled', 400, 'LEAVE_ALREADY_CANCELLED');
    }

    leave.status = 'CANCELLED';
    leave.cancelledBy = actorObjectId;
    leave.cancelledAt = new Date();
    await leave.save({ session });

    await AuditService.record({
      actorId: actorObjectId,
      actorRole: actor.role,
      action: 'LEAVE_CANCELLED',
      resource: 'leaves',
      resourceId: leave._id.toString(),
      ip: actor.ip ?? null,
      userAgent: actor.userAgent ?? null,
      metadata: {
        staffId: leave.staffId.toString(),
        startDate: leave.startDate,
        endDate: leave.endDate,
      },
      session,
    });

    return toStaffLeaveView(leave);
  });
}

/**
 * Lists leaves with role-based scoping (OWNER/ADMIN all, DOCTOR own only) and pagination.
 */
export async function listLeaves(
  filters: ListLeavesFilters,
  actor: StaffActor,
): Promise<StaffLeaveListResult> {
  const queryFilter: Record<string, unknown> = {};

  if (actor.role === 'OWNER' || actor.role === 'ADMIN') {
    if (filters.staffId !== undefined) {
      queryFilter['staffId'] = parseObjectId(filters.staffId, 'staffId');
    }
  }
  else if (actor.role === 'DOCTOR')
  {
    if (filters.staffId !== undefined && filters.staffId !== actor.id) {
      throw TryError('Doctors can view their own leaves only', 403, 'FORBIDDEN');
    }
    queryFilter['staffId'] = parseObjectId(actor.id, 'staffId');
  }
  else
  {
    throw TryError('Insufficient permissions to view leaves', 403, 'FORBIDDEN');
  }

  if (filters.status !== undefined) {
    queryFilter['status'] = filters.status;
  }

  if (filters.from !== undefined) {
    if (!isValidIstDateString(filters.from)) {
      throw TryError('Invalid from date format, expected YYYY-MM-DD', 400, 'INVALID_DATE');
    }
    queryFilter['endDate'] = { $gte: filters.from };
  }

  if (filters.to !== undefined) {
    if (!isValidIstDateString(filters.to)) {
      throw TryError('Invalid to date format, expected YYYY-MM-DD', 400, 'INVALID_DATE');
    }
    queryFilter['startDate'] = { $lte: filters.to };
  }

  if (filters.from !== undefined && filters.to !== undefined && filters.to < filters.from) {
    throw TryError('to date cannot be before from date', 400, 'INVALID_DATE_RANGE');
  }

  const parsedPagination = paginationQuerySchema.parse({
    page: filters.page,
    limit: filters.limit,
  });
  const { page, limit, skip } = getPagination(parsedPagination);

  const [docs, total] = await Promise.all([
    StaffLeaveModel.find(queryFilter)
      .sort({ startDate: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    StaffLeaveModel.countDocuments(queryFilter),
  ]);

  return {
    items: docs.map(toStaffLeaveView),
    meta: buildPaginationMeta(total, page, limit),
  };
}

/**
 * Internal auth helper: loads a non-deleted staff member by email including security fields.
 */
export async function findByEmailForAuth(email: string): Promise<StaffAuthRecord | null> {
  const normalizedEmail = email.trim().toLowerCase();
  const doc = await StaffModel.findOne({
    email: normalizedEmail,
    deletedAt: null,
  })
    .select('+passwordHash +failedLoginAttempts +lockUntil')
    .lean();

  if (!doc) {
    return null;
  }

  return {
    id: doc._id.toString(),
    fullName: doc.fullName,
    email: doc.email,
    phone: doc.phone,
    passwordHash: doc.passwordHash,
    mustChangePassword: doc.mustChangePassword,
    role: doc.role,
    isActive: doc.isActive,
    failedLoginAttempts: doc.failedLoginAttempts ?? 0,
    lockUntil: doc.lockUntil ?? null,
    lastLoginAt: doc.lastLoginAt ?? null,
    sessionsValidAfter: doc.sessionsValidAfter,
    doctorProfile: toDoctorProfilePlain(doc.doctorProfile),
    shifts: toShiftsPlain(doc.shifts),
  };
}

/**
 * Internal auth helper: loads a non-deleted staff member by ID for live role and session checks.
 */
export async function findByIdForAuth(staffId: string): Promise<StaffFullView | null> {
  if (!Types.ObjectId.isValid(staffId)) {
    return null;
  }
  const doc = await StaffModel.findOne({
    _id: new Types.ObjectId(staffId),
    deletedAt: null,
  }).lean();

  if (!doc) {
    return null;
  }

  return toStaffFullView(doc);
}

/**
 * Internal auth helper: atomically increments failed login counter, resets expired locks,
 * and applies account lockout when threshold is reached.
 */
export async function recordFailedLogin(staffId: string): Promise<{
  failedLoginAttempts: number;
  lockUntil: Date | null;
  isLocked: boolean;
}> {
  const targetId = parseObjectId(staffId, 'staffId');
  const now = new Date();

  // Reset expired lockout counter before incrementing so a user isn't re-locked on the first retry.
  await StaffModel.updateOne(
    {
      _id: targetId,
      deletedAt: null,
      lockUntil: { $ne: null, $lte: now },
    },
    {
      $set: {
        failedLoginAttempts: 0,
        lockUntil: null,
      },
    },
  );

  const updated = await StaffModel.findOneAndUpdate(
    { _id: targetId, deletedAt: null },
    { $inc: { failedLoginAttempts: 1 } },
    { returnDocument: 'after' },
  ).select('+failedLoginAttempts +lockUntil');

  if (!updated) {
    throw TryError('Staff member not found', 404, 'STAFF_NOT_FOUND');
  }

  const attempts = updated.failedLoginAttempts ?? 0;
  let lockUntil = updated.lockUntil ?? null;
  const shouldLock = attempts >= MAX_FAILED_LOGIN_ATTEMPTS;

  if (shouldLock && (lockUntil === null || lockUntil.getTime() <= now.getTime())) {
    lockUntil = new Date(now.getTime() + LOCKOUT_DURATION_MS);
    await StaffModel.updateOne(
      {
        _id: targetId,
        deletedAt: null,
        failedLoginAttempts: { $gte: MAX_FAILED_LOGIN_ATTEMPTS },
      },
      { $set: { lockUntil } },
    );
  }

  return {
    failedLoginAttempts: attempts,
    lockUntil,
    isLocked: shouldLock,
  };
}

/**
 * Internal auth helper: resets failed login counters and updates lastLoginAt on successful login.
 */
export async function recordSuccessfulLogin(staffId: string): Promise<void> {
  const targetId = parseObjectId(staffId, 'staffId');
  await StaffModel.updateOne(
    { _id: targetId, deletedAt: null },
    {
      $set: {
        failedLoginAttempts: 0,
        lockUntil: null,
        lastLoginAt: new Date(),
      },
    },
  );
}

/**
 * Internal auth helper: changes a staff member's own password, clears mustChangePassword, and invalidates sessions.
 */
export async function changeOwnPassword(
  staffId: string,
  currentPassword: string,
  newPassword: string,
  context: AuditRequestContext = {},
): Promise<void> {
  const targetId = parseObjectId(staffId, 'staffId');
  assertPasswordStrength(newPassword);

  await runInTransaction(async (session) => {
    const doc = await StaffModel.findOne({ _id: targetId, deletedAt: null })
      .select('+passwordHash')
      .session(session);

    if (!doc) {
      throw TryError('Staff member not found', 404, 'STAFF_NOT_FOUND');
    }
    if (!doc.isActive) {
      throw TryError('Account is disabled', 403, 'ACCOUNT_DISABLED');
    }

    const matches = await bcrypt.compare(currentPassword, doc.passwordHash);
    if (!matches) {
      throw TryError('Current password is incorrect', 400, 'INVALID_CURRENT_PASSWORD');
    }

    if (currentPassword === newPassword) {
      throw TryError('New password must differ from current password', 400, 'PASSWORD_UNCHANGED');
    }

    doc.passwordHash = await bcrypt.hash(newPassword, env.BCRYPT_SALT_ROUNDS);
    doc.mustChangePassword = false;
    doc.sessionsValidAfter = nextSessionsValidAfter(doc.sessionsValidAfter);
    doc.failedLoginAttempts = 0;
    doc.lockUntil = null;
    await doc.save({ session });

    await AuditService.record({
      actorId: doc._id,
      actorRole: doc.role,
      action: 'AUTH_PASSWORD_CHANGED',
      resource: 'auth',
      resourceId: doc._id.toString(),
      ip: context.ip ?? null,
      userAgent: context.userAgent ?? null,
      session,
    });
  });
}

/**
 * Internal auth helper: updates password during reset-password token redemption inside caller's transaction.
 */
export async function setPasswordFromReset(
  staffId: string,
  newPassword: string,
  session: ClientSession,
): Promise<StaffFullView> {
  assertPasswordStrength(newPassword);
  const targetId = parseObjectId(staffId, 'staffId');
  const passwordHash = await bcrypt.hash(newPassword, env.BCRYPT_SALT_ROUNDS);

  const doc = await StaffModel.findOne({ _id: targetId, deletedAt: null }).session(session);
  if (!doc) {
    throw TryError('Staff member not found', 404, 'STAFF_NOT_FOUND');
  }
  if (!doc.isActive) {
    throw TryError('Account is disabled', 403, 'ACCOUNT_DISABLED');
  }

  doc.passwordHash = passwordHash;
  doc.mustChangePassword = false;
  doc.sessionsValidAfter = nextSessionsValidAfter(doc.sessionsValidAfter);
  doc.failedLoginAttempts = 0;
  doc.lockUntil = null;
  await doc.save({ session });

  return toStaffFullView(doc);
}
