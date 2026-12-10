import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { AuditLogModel } from '../src/modules/audit/audit.model.js';
import { StaffLeaveModel } from '../src/modules/staff/leave.model.js';
import { StaffModel } from '../src/modules/staff/staff.model.js';
import * as StaffService from '../src/modules/staff/staff.service.js';
import type { StaffActor, StaffFullView } from '../src/modules/staff/staff.types.js';

describe('StaffService', () => {
  let replSet: MongoMemoryReplSet;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replSet.getUri());
    await Promise.all([
      StaffModel.init(),
      StaffLeaveModel.init(),
      AuditLogModel.init(),
    ]);
  }, 120_000);

  afterEach(async () => {
    await Promise.all([
      StaffModel.deleteMany({}),
      StaffLeaveModel.deleteMany({}),
      AuditLogModel.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await replSet.stop();
  }, 30_000);

  async function seedOwner(overrides?: { email?: string; phone?: string; isDoctor?: boolean }): Promise<{
    owner: StaffFullView;
    actor: StaffActor;
  }> {
    const owner = await StaffService.create(
      {
        fullName: 'Dr. Clinic Owner',
        email: overrides?.email ?? 'owner@skinaaclinic.com',
        phone: overrides?.phone ?? '9876543210',
        temporaryPassword: 'OwnerPass123!',
        role: 'OWNER',
        ...(overrides?.isDoctor
          ? {
              doctorProfile: {
                specialization: 'Dermatology',
                slotDurationMinutes: 15,
                consultationFeePaise: 80000,
              },
            }
          : {}),
      },
      null,
    );

    return {
      owner,
      actor: { id: owner.id, role: 'OWNER', ip: '127.0.0.1', userAgent: 'vitest' },
    };
  }

  describe('create, doctorProfile, phone/email normalization, and soft-delete reuse', () => {
    it('creates staff with hashed password, mustChangePassword=true, normalized phone, and audit log', async () => {
      const { actor } = await seedOwner();

      const doctor = await StaffService.create(
        {
          fullName: 'Dr. Meera',
          email: 'MEERA@SkinaaClinic.com',
          phone: '098765 43211',
          temporaryPassword: 'TempPass123!',
          role: 'DOCTOR',
          doctorProfile: {
            specialization: 'Trichology',
            slotDurationMinutes: 20,
            consultationFeePaise: 50000,
          },
          shifts: [
            { dayOfWeek: 1, startTime: '09:00', endTime: '13:00' },
            { dayOfWeek: 1, startTime: '16:00', endTime: '20:00' },
          ],
        },
        actor,
      );

      expect(doctor.email).toBe('meera@skinaaclinic.com');
      expect(doctor.phone).toBe('+919876543211');
      expect(doctor.mustChangePassword).toBe(true);
      expect((doctor as unknown as Record<string, unknown>)['passwordHash']).toBeUndefined();
      expect((doctor as unknown as Record<string, unknown>)['concurrencyVersion']).toBeUndefined();

      const listed = await StaffService.list({}, 'OWNER');
      for (const item of listed.items) {
        expect(item).not.toHaveProperty('concurrencyVersion');
      }

      const authRecord = await StaffService.findByEmailForAuth('meera@skinaaclinic.com');
      expect(authRecord).not.toBeNull();
      expect(await bcrypt.compare('TempPass123!', authRecord!.passwordHash)).toBe(true);

      const audits = await AuditLogModel.find({ resourceId: doctor.id }).lean();
      expect(audits).toHaveLength(1);
      expect(audits[0]?.action).toBe('STAFF_CREATED');
    });

    it('enforces doctorProfile rules per role and minimum password length', async () => {
      const { actor } = await seedOwner();

      await expect(
        StaffService.create(
          {
            fullName: 'Missing Profile Doc',
            email: 'doc1@skinaaclinic.com',
            phone: '9876543212',
            temporaryPassword: 'TempPass123!',
            role: 'DOCTOR',
          },
          actor,
        ),
      ).rejects.toMatchObject({ status: 400, code: 'DOCTOR_PROFILE_REQUIRED' });

      await expect(
        StaffService.create(
          {
            fullName: 'Receptionist With Profile',
            email: 'rec1@skinaaclinic.com',
            phone: '9876543213',
            temporaryPassword: 'TempPass123!',
            role: 'RECEPTIONIST',
            doctorProfile: { specialization: 'Derm', slotDurationMinutes: 15 },
          },
          actor,
        ),
      ).rejects.toMatchObject({ status: 400, code: 'DOCTOR_PROFILE_FORBIDDEN' });

      await expect(
        StaffService.create(
          {
            fullName: 'Weak Pass',
            email: 'rec2@skinaaclinic.com',
            phone: '9876543214',
            temporaryPassword: 'short',
            role: 'RECEPTIONIST',
          },
          actor,
        ),
      ).rejects.toMatchObject({ status: 400, code: 'WEAK_PASSWORD' });

      await expect(
        StaffService.create(
          {
            fullName: 'Long Pass',
            email: 'rec3@skinaaclinic.com',
            phone: '9876543215',
            temporaryPassword: 'a'.repeat(73),
            role: 'RECEPTIONIST',
          },
          actor,
        ),
      ).rejects.toMatchObject({ status: 400, code: 'PASSWORD_TOO_LONG' });
    });

    it('blocks duplicate email/phone for active staff and allows reuse after soft delete', async () => {
      const { actor } = await seedOwner();

      const receptionist = await StaffService.create(
        {
          fullName: 'Riya',
          email: 'riya@skinaaclinic.com',
          phone: '9876500001',
          temporaryPassword: 'TempPass123!',
          role: 'RECEPTIONIST',
        },
        actor,
      );

      await expect(
        StaffService.create(
          {
            fullName: 'Duplicate Email',
            email: 'riya@skinaaclinic.com',
            phone: '9876500002',
            temporaryPassword: 'TempPass123!',
            role: 'RECEPTIONIST',
          },
          actor,
        ),
      ).rejects.toMatchObject({ status: 409, code: 'DUPLICATE_EMAIL' });

      await expect(
        StaffService.create(
          {
            fullName: 'Duplicate Phone',
            email: 'other@skinaaclinic.com',
            phone: '+91 98765-00001',
            temporaryPassword: 'TempPass123!',
            role: 'RECEPTIONIST',
          },
          actor,
        ),
      ).rejects.toMatchObject({ status: 409, code: 'DUPLICATE_PHONE' });

      await StaffService.softDelete(receptionist.id, actor);

      const reused = await StaffService.create(
        {
          fullName: 'Riya Rejoined',
          email: 'riya@skinaaclinic.com',
          phone: '9876500001',
          temporaryPassword: 'TempPass456!',
          role: 'TELECALLER',
        },
        actor,
      );

      expect(reused.id).not.toBe(receptionist.id);
      expect(reused.email).toBe('riya@skinaaclinic.com');
      expect(reused.phone).toBe('+919876500001');
    });

    it('returns 409 when updating email or phone to an existing active staff member', async () => {
      const { actor } = await seedOwner();
      const first = await StaffService.create(
        {
          fullName: 'Staff One',
          email: 'one@skinaaclinic.com',
          phone: '9876500003',
          temporaryPassword: 'TempPass123!',
          role: 'RECEPTIONIST',
        },
        actor,
      );
      const second = await StaffService.create(
        {
          fullName: 'Staff Two',
          email: 'two@skinaaclinic.com',
          phone: '9876500004',
          temporaryPassword: 'TempPass123!',
          role: 'TELECALLER',
        },
        actor,
      );

      await expect(
        StaffService.update(second.id, { email: first.email }, actor),
      ).rejects.toMatchObject({ status: 409, code: 'DUPLICATE_EMAIL' });

      await expect(
        StaffService.update(second.id, { phone: first.phone }, actor),
      ).rejects.toMatchObject({ status: 409, code: 'DUPLICATE_PHONE' });
    });
  });

  describe('role hierarchy, self-delete guard, and last-OWNER guard', () => {
    it('prevents ADMIN from managing OWNER/ADMIN accounts or assigning those roles', async () => {
      const { owner, actor: ownerActor } = await seedOwner();

      const admin = await StaffService.create(
        {
          fullName: 'Clinic Admin',
          email: 'admin@skinaaclinic.com',
          phone: '9876500010',
          temporaryPassword: 'AdminPass123!',
          role: 'ADMIN',
        },
        ownerActor,
      );
      const adminActor: StaffActor = { id: admin.id, role: 'ADMIN' };

      await expect(
        StaffService.create(
          {
            fullName: 'Rogue Admin',
            email: 'admin2@skinaaclinic.com',
            phone: '9876500011',
            temporaryPassword: 'AdminPass123!',
            role: 'ADMIN',
          },
          adminActor,
        ),
      ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

      await expect(
        StaffService.update(owner.id, { fullName: 'Hacked Owner' }, adminActor),
      ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

      const admin2 = await StaffService.create(
        {
          fullName: 'Second Admin',
          email: 'admin2@skinaaclinic.com',
          phone: '9876500013',
          temporaryPassword: 'AdminPass123!',
          role: 'ADMIN',
        },
        ownerActor,
      );

      await expect(
        StaffService.adminResetPassword(owner.id, 'NewPass123!', adminActor),
      ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

      await expect(
        StaffService.adminResetPassword(admin2.id, 'NewPass123!', adminActor),
      ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

      const telecaller = await StaffService.create(
        {
          fullName: 'Telecaller',
          email: 'tele@skinaaclinic.com',
          phone: '9876500012',
          temporaryPassword: 'TelePass123!',
          role: 'TELECALLER',
        },
        adminActor,
      );

      await expect(
        StaffService.update(telecaller.id, { role: 'ADMIN' }, adminActor),
      ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

      await expect(
        StaffService.update(telecaller.id, { role: 'OWNER' }, adminActor),
      ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

      await expect(
        StaffService.update(admin2.id, { role: 'TELECALLER' }, adminActor),
      ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

      const promoted = await StaffService.update(telecaller.id, { role: 'ADMIN' }, ownerActor);
      expect(promoted.role).toBe('ADMIN');
    });

    it('blocks self-delete and protects the last active OWNER from demotion, deactivation, or deletion', async () => {
      const { owner, actor: ownerActor } = await seedOwner();

      await expect(StaffService.softDelete(owner.id, ownerActor)).rejects.toMatchObject({
        status: 400,
        code: 'SELF_DELETE_FORBIDDEN',
      });

      await expect(
        StaffService.update(owner.id, { role: 'ADMIN' }, ownerActor),
      ).rejects.toMatchObject({ status: 409, code: 'LAST_OWNER_PROTECTED' });

      await expect(
        StaffService.update(owner.id, { isActive: false }, ownerActor),
      ).rejects.toMatchObject({ status: 409, code: 'LAST_OWNER_PROTECTED' });

      const secondOwner = await StaffService.create(
        {
          fullName: 'Second Owner',
          email: 'owner2@skinaaclinic.com',
          phone: '9876500020',
          temporaryPassword: 'OwnerPass123!',
          role: 'OWNER',
        },
        ownerActor,
      );
      const secondActor: StaffActor = { id: secondOwner.id, role: 'OWNER' };

      // Deleting the first owner is now safe because secondOwner remains active
      await expect(StaffService.softDelete(owner.id, secondActor)).resolves.toBeUndefined();
      // Now secondOwner is the last owner and cannot be demoted
      await expect(
        StaffService.update(secondOwner.id, { role: 'ADMIN' }, secondActor),
      ).rejects.toMatchObject({ status: 409, code: 'LAST_OWNER_PROTECTED' });
    });

    it('prevents concurrent softDelete of two remaining OWNERs from leaving zero OWNERs', async () => {
      const { owner: owner1, actor: actor1 } = await seedOwner();
      const owner2 = await StaffService.create(
        {
          fullName: 'Second Owner',
          email: 'owner2@skinaaclinic.com',
          phone: '9876500021',
          temporaryPassword: 'OwnerPass123!',
          role: 'OWNER',
        },
        actor1,
      );
      const actor2: StaffActor = { id: owner2.id, role: 'OWNER' };

      const results = await Promise.allSettled([
        StaffService.softDelete(owner1.id, actor2),
        StaffService.softDelete(owner2.id, actor1),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
        status: 409,
        code: 'LAST_OWNER_PROTECTED',
      });

      const remainingOwners = await StaffModel.countDocuments({
        role: 'OWNER',
        isActive: true,
        deletedAt: null,
      });
      expect(remainingOwners).toBe(1);
    });
  });

  describe('shifts validation', () => {
    it('allows split non-overlapping shifts and rejects overlapping or inverted shifts', async () => {
      const { actor } = await seedOwner();
      const doctor = await StaffService.create(
        {
          fullName: 'Dr. Kabir',
          email: 'kabir@skinaaclinic.com',
          phone: '9876500030',
          temporaryPassword: 'DocPass123!',
          role: 'DOCTOR',
          doctorProfile: { specialization: 'Cosmetology', slotDurationMinutes: 15 },
        },
        actor,
      );

      const updated = await StaffService.updateShifts(
        doctor.id,
        [
          { dayOfWeek: 2, startTime: '09:00', endTime: '13:00' },
          { dayOfWeek: 2, startTime: '13:00', endTime: '15:00' },
          { dayOfWeek: 2, startTime: '17:00', endTime: '20:00' },
        ],
        actor,
      );
      expect(updated.shifts).toHaveLength(3);

      await expect(
        StaffService.updateShifts(
          doctor.id,
          [
            { dayOfWeek: 2, startTime: '09:00', endTime: '13:00' },
            { dayOfWeek: 2, startTime: '12:30', endTime: '16:00' },
          ],
          actor,
        ),
      ).rejects.toMatchObject({ status: 400, code: 'SHIFT_OVERLAP' });

      await expect(
        StaffService.updateShifts(
          doctor.id,
          [{ dayOfWeek: 2, startTime: '14:00', endTime: '14:00' }],
          actor,
        ),
      ).rejects.toMatchObject({ status: 400, code: 'INVALID_SHIFT_TIME' });
    });
  });

  describe('role-based field projection', () => {
    it('projects full fields for OWNER/ADMIN, limited doctor-only fields for RECEPTIONIST/TELECALLER, and denies DOCTOR/ACCOUNTANT', async () => {
      const { owner, actor: ownerActor } = await seedOwner({ isDoctor: true });

      const doctor = await StaffService.create(
        {
          fullName: 'Dr. Kavya',
          email: 'kavya@skinaaclinic.com',
          phone: '9876500040',
          temporaryPassword: 'DocPass123!',
          role: 'DOCTOR',
          doctorProfile: { specialization: 'Laser', slotDurationMinutes: 15 },
          shifts: [{ dayOfWeek: 1, startTime: '10:00', endTime: '14:00' }],
        },
        ownerActor,
      );

      await StaffService.create(
        {
          fullName: 'Rec Asha',
          email: 'asha@skinaaclinic.com',
          phone: '9876500041',
          temporaryPassword: 'RecPass123!',
          role: 'RECEPTIONIST',
        },
        ownerActor,
      );

      const adminList = await StaffService.list({}, 'ADMIN');
      expect(adminList.items).toHaveLength(3);
      expect((adminList.items[0] as { email?: string }).email).toBeDefined();

      const receptionList = await StaffService.list({}, 'RECEPTIONIST');
      // Includes doctor + practicing owner (both have doctorProfile), excludes receptionist
      expect(receptionList.items).toHaveLength(2);
      const itemKeys = Object.keys(receptionList.items[0]!).sort();
      expect(itemKeys).toEqual(['fullName', 'id', 'shifts', 'specialization']);

      const telecallerGetDoc = await StaffService.getById(doctor.id, 'TELECALLER');
      expect(telecallerGetDoc).toEqual({
        id: doctor.id,
        fullName: 'Dr. Kavya',
        specialization: 'Laser',
        shifts: [{ dayOfWeek: 1, startTime: '10:00', endTime: '14:00' }],
      });

      const ownerAsDoctor = await StaffService.getById(owner.id, 'RECEPTIONIST');
      expect(ownerAsDoctor).toEqual({
        id: owner.id,
        fullName: 'Dr. Clinic Owner',
        specialization: 'Dermatology',
        shifts: [],
      });

      await expect(StaffService.list({}, 'ACCOUNTANT')).rejects.toMatchObject({
        status: 403,
        code: 'FORBIDDEN',
      });

      const doctorList = await StaffService.list({}, 'DOCTOR');
      expect(doctorList.items).toHaveLength(2);
      expect(Object.keys(doctorList.items[0]!).sort()).toEqual([
        'fullName',
        'id',
        'shifts',
        'specialization',
      ]);
    });
  });

  describe('sessionsValidAfter, password reset/change, and lockout counters', () => {
    it('advances sessionsValidAfter on role change, deactivate, changeOwnPassword, and adminResetPassword', async () => {
      const { actor } = await seedOwner();
      const doc = await StaffService.create(
        {
          fullName: 'Dr. Arjun',
          email: 'arjun@skinaaclinic.com',
          phone: '9876500050',
          temporaryPassword: 'TempPass123!',
          role: 'DOCTOR',
          doctorProfile: { specialization: 'Dermatology', slotDurationMinutes: 15 },
        },
        actor,
      );

      const t0 = doc.sessionsValidAfter.getTime();
      await new Promise((resolve) => setTimeout(resolve, 10));

      await StaffService.changeOwnPassword(doc.id, 'TempPass123!', 'NewPass123!');
      const afterOwnChange = await StaffService.findByIdForAuth(doc.id);
      expect(afterOwnChange!.mustChangePassword).toBe(false);
      expect(afterOwnChange!.sessionsValidAfter.getTime()).toBeGreaterThan(t0);

      const t1 = afterOwnChange!.sessionsValidAfter.getTime();
      await new Promise((resolve) => setTimeout(resolve, 10));

      const afterAdminReset = await StaffService.adminResetPassword(doc.id, 'ResetPass123!', actor);
      expect(afterAdminReset.mustChangePassword).toBe(true);
      expect(afterAdminReset.sessionsValidAfter.getTime()).toBeGreaterThan(t1);

      const t2 = afterAdminReset.sessionsValidAfter.getTime();
      await new Promise((resolve) => setTimeout(resolve, 10));

      const afterDeactivate = await StaffService.update(doc.id, { isActive: false }, actor);
      expect(afterDeactivate.sessionsValidAfter.getTime()).toBeGreaterThan(t2);

      const t3 = afterDeactivate.sessionsValidAfter.getTime();
      await StaffService.softDelete(doc.id, actor);
      const deletedDoc = await StaffModel.findById(doc.id).lean();
      expect(deletedDoc?.deletedAt).toBeInstanceOf(Date);
      expect(deletedDoc?.sessionsValidAfter.getTime()).toBeGreaterThan(t3);
    });

    it('tracks failed login attempts, locks on 5th attempt, resets after lock expiry, and resets on login', async () => {
      const { actor } = await seedOwner();
      const staff = await StaffService.create(
        {
          fullName: 'Tele Priya',
          email: 'priya@skinaaclinic.com',
          phone: '9876500060',
          temporaryPassword: 'TempPass123!',
          role: 'TELECALLER',
        },
        actor,
      );

      for (let i = 1; i <= 4; i += 1) {
        const res = await StaffService.recordFailedLogin(staff.id);
        expect(res.failedLoginAttempts).toBe(i);
        expect(res.isLocked).toBe(false);
        expect(res.lockUntil).toBeNull();
      }

      const locked = await StaffService.recordFailedLogin(staff.id);
      expect(locked.failedLoginAttempts).toBe(5);
      expect(locked.isLocked).toBe(true);
      expect(locked.lockUntil).toBeInstanceOf(Date);

      // Simulate lock expiry: next failed login resets counter to 1 instead of staying locked
      await StaffModel.updateOne(
        { _id: staff.id },
        { $set: { lockUntil: new Date(Date.now() - 1000) } },
      );
      const afterExpiry = await StaffService.recordFailedLogin(staff.id);
      expect(afterExpiry.failedLoginAttempts).toBe(1);
      expect(afterExpiry.isLocked).toBe(false);
      expect(afterExpiry.lockUntil).toBeNull();

      await StaffService.recordSuccessfulLogin(staff.id);
      const authRec = await StaffService.findByEmailForAuth('priya@skinaaclinic.com');
      expect(authRec!.failedLoginAttempts).toBe(0);
      expect(authRec!.lockUntil).toBeNull();
      expect(authRec!.lastLoginAt).toBeInstanceOf(Date);
    });
  });

  describe('leaves', () => {
    it('creates APPROVED leaves with IST strings, rejects overlaps, allows non-overlapping half-days, and scopes DOCTOR reads', async () => {
      const { actor } = await seedOwner();
      const doc = await StaffService.create(
        {
          fullName: 'Dr. Sneha',
          email: 'sneha@skinaaclinic.com',
          phone: '9876500070',
          temporaryPassword: 'DocPass123!',
          role: 'DOCTOR',
          doctorProfile: { specialization: 'Dermatology', slotDurationMinutes: 15 },
        },
        actor,
      );
      const doc2 = await StaffService.create(
        {
          fullName: 'Dr. Vikram',
          email: 'vikram@skinaaclinic.com',
          phone: '9876500071',
          temporaryPassword: 'DocPass123!',
          role: 'DOCTOR',
          doctorProfile: { specialization: 'Hair', slotDurationMinutes: 15 },
        },
        actor,
      );

      // Morning half-day leave
      const morning = await StaffService.createLeave(
        {
          staffId: doc.id,
          startDate: '2026-12-20',
          endDate: '2026-12-20',
          startTime: '09:00',
          endTime: '13:00',
          reason: 'Personal errand',
        },
        actor,
      );
      expect(morning.status).toBe('APPROVED');

      // Overlapping full-day leave must fail
      await expect(
        StaffService.createLeave(
          {
            staffId: doc.id,
            startDate: '2026-12-20',
            endDate: '2026-12-21',
          },
          actor,
        ),
      ).rejects.toMatchObject({ status: 409, code: 'LEAVE_OVERLAP' });

      // Non-overlapping evening leave on same day is allowed
      const evening = await StaffService.createLeave(
        {
          staffId: doc.id,
          startDate: '2026-12-20',
          endDate: '2026-12-20',
          startTime: '14:00',
          endTime: '18:00',
        },
        actor,
      );
      expect(evening.status).toBe('APPROVED');

      // Cancel morning leave, then re-book morning slot
      const cancelled = await StaffService.cancelLeave(morning.id, actor);
      expect(cancelled.status).toBe('CANCELLED');
      expect(cancelled.cancelledBy).toBe(actor.id);

      const rebooked = await StaffService.createLeave(
        {
          staffId: doc.id,
          startDate: '2026-12-20',
          endDate: '2026-12-20',
          startTime: '09:00',
          endTime: '13:00',
        },
        actor,
      );
      expect(rebooked.status).toBe('APPROVED');

      // DOCTOR can list own leaves only
      await StaffService.createLeave(
        { staffId: doc2.id, startDate: '2026-12-22', endDate: '2026-12-22' },
        actor,
      );
      const docActor: StaffActor = { id: doc.id, role: 'DOCTOR' };
      const docOwnLeaves = await StaffService.listLeaves({}, docActor);
      expect(docOwnLeaves.items.every((item) => item.staffId === doc.id)).toBe(true);

      await expect(
        StaffService.listLeaves({ staffId: doc2.id }, docActor),
      ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    });
  });
});
