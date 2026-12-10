import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import mongoose, { Types } from 'mongoose';
import { env } from '../../config/env.js';
import { generateOpaqueToken, hashToken } from '../../utils/crypto.js';
import { TryError } from '../../utils/error.js';
import { logger } from '../../utils/logger.js';
import * as AuditService from '../audit/audit.service.js';
import * as StaffService from '../staff/staff.service.js';
import type { AuditRequestContext, StaffFullView, StaffRole } from '../staff/staff.types.js';
import { PasswordResetTokenModel, RefreshTokenModel } from './auth.model.js';
import { getPermissionsForRole } from './auth.permissions.js';
import type {
  AccessTokenPayload,
  AuthSessionResult,
  AuthUserProfile,
  LoginInput,
  RefreshTokenPayload,
} from './auth.types.js';

// Valid bcrypt hash used when email does not exist or account is locked to keep response timing uniform.
const DUMMY_BCRYPT_HASH = '$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';
const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000;
const REFRESH_ROTATION_GRACE_WINDOW_MS = 10 * 1000;

function signAccessToken(staffId: string, role: StaffRole): {
  token: string;
  maxAgeMs: number;
} {
  const payload: AccessTokenPayload = {
    sub: staffId,
    role,
    type: 'access',
  };
  const token = jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  });
  const decoded = jwt.decode(token) as jwt.JwtPayload | null;
  const iatSeconds = decoded?.iat;
  const expSeconds = decoded?.exp;
  if (typeof iatSeconds !== 'number' || typeof expSeconds !== 'number') {
    throw TryError('Failed to encode access token expiry', 500, 'INTERNAL_SERVER_ERROR');
  }
  return {
    token,
    maxAgeMs: (expSeconds - iatSeconds) * 1000,
  };
}

function signRefreshToken(staffId: string, familyId: string): {
  token: string;
  tokenHash: string;
  expiresAt: Date;
  maxAgeMs: number;
} {
  const payload: RefreshTokenPayload = {
    sub: staffId,
    familyId,
    jti: generateOpaqueToken(16),
    type: 'refresh',
  };
  const token = jwt.sign(payload, env.JWT_REFRESH_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.JWT_REFRESH_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  });
  const decoded = jwt.decode(token) as jwt.JwtPayload | null;
  const iatSeconds = decoded?.iat;
  const expSeconds = decoded?.exp;
  if (typeof iatSeconds !== 'number' || typeof expSeconds !== 'number') {
    throw TryError('Failed to encode refresh token expiry', 500, 'INTERNAL_SERVER_ERROR');
  }
  return {
    token,
    tokenHash: hashToken(token),
    expiresAt: new Date(expSeconds * 1000),
    maxAgeMs: (expSeconds - iatSeconds) * 1000,
  };
}

/**
 * Verifies a JWT access token and returns its validated payload.
 */
export function verifyAccessToken(token: string): AccessTokenPayload {
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
    });
    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      decoded['type'] !== 'access' ||
      typeof decoded['sub'] !== 'string' ||
      typeof decoded['role'] !== 'string'
    ) {
      throw TryError('Invalid access token', 401, 'INVALID_TOKEN');
    }

    return {
      sub: decoded['sub'],
      role: decoded['role'] as StaffRole,
      type: 'access',
      ...(typeof decoded['iat'] === 'number' ? { iat: decoded['iat'] } : {}),
      ...(typeof decoded['exp'] === 'number' ? { exp: decoded['exp'] } : {}),
    };
  }
  catch (err: unknown)
  {
    if (err instanceof jwt.TokenExpiredError) {
      throw TryError('Access token expired', 401, 'TOKEN_EXPIRED');
    }
    if (err instanceof Error && 'status' in err) {
      throw err;
    }
    throw TryError('Invalid access token', 401, 'INVALID_TOKEN');
  }
}

function verifyRefreshTokenJwt(token: string): RefreshTokenPayload {
  try {
    const decoded = jwt.verify(token, env.JWT_REFRESH_SECRET, {
      algorithms: ['HS256'],
    });
    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      decoded['type'] !== 'refresh' ||
      typeof decoded['sub'] !== 'string' ||
      typeof decoded['familyId'] !== 'string' ||
      typeof decoded['jti'] !== 'string'
    ) {
      throw TryError('Invalid refresh token', 401, 'INVALID_REFRESH_TOKEN');
    }

    return {
      sub: decoded['sub'],
      familyId: decoded['familyId'],
      jti: decoded['jti'],
      type: 'refresh',
      ...(typeof decoded['iat'] === 'number' ? { iat: decoded['iat'] } : {}),
      ...(typeof decoded['exp'] === 'number' ? { exp: decoded['exp'] } : {}),
    };
  }
  catch (err: unknown)
  {
    if (err instanceof jwt.TokenExpiredError) {
      throw TryError('Refresh token expired', 401, 'REFRESH_TOKEN_EXPIRED');
    }
    if (err instanceof Error && 'status' in err) {
      throw err;
    }
    throw TryError('Invalid refresh token', 401, 'INVALID_REFRESH_TOKEN');
  }
}

function toAuthUserProfile(staff: {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  role: StaffRole;
  mustChangePassword: boolean;
  doctorProfile: StaffFullView['doctorProfile'];
  shifts: StaffFullView['shifts'];
  lastLoginAt: Date | null;
}): AuthUserProfile {
  return {
    id: staff.id,
    fullName: staff.fullName,
    email: staff.email,
    phone: staff.phone,
    role: staff.role,
    mustChangePassword: staff.mustChangePassword,
    doctorProfile: staff.doctorProfile,
    shifts: staff.shifts,
    lastLoginAt: staff.lastLoginAt,
    permissions: getPermissionsForRole(staff.role),
  };
}

async function revokeTokenFamily(familyId: string, reason: string): Promise<void> {
  await RefreshTokenModel.updateMany(
    { familyId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: reason } },
  );
}

/**
 * Authenticates a staff member by email and password, handling timing protection,
 * account lockout, refresh token family creation, and audit logging.
 */
export async function login(input: LoginInput): Promise<AuthSessionResult> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const context = input.context ?? {};
  const staff = await StaffService.findByEmailForAuth(normalizedEmail);

  if (!staff) {
    await bcrypt.compare(input.password, DUMMY_BCRYPT_HASH);
    await AuditService.recordSafe({
      action: 'AUTH_LOGIN_FAILURE',
      resource: 'auth',
      status: 'FAILURE',
      ip: context.ip ?? null,
      userAgent: context.userAgent ?? null,
      metadata: {
        email: normalizedEmail,
        reason: 'USER_NOT_FOUND',
      },
    });
    throw TryError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  if (!staff.isActive) {
    await bcrypt.compare(input.password, staff.passwordHash);
    await AuditService.recordSafe({
      actorId: staff.id,
      actorRole: staff.role,
      action: 'AUTH_LOGIN_FAILURE',
      resource: 'auth',
      resourceId: staff.id,
      status: 'FAILURE',
      ip: context.ip ?? null,
      userAgent: context.userAgent ?? null,
      metadata: {
        reason: 'ACCOUNT_DISABLED',
      },
    });
    throw TryError('Account is disabled', 403, 'ACCOUNT_DISABLED');
  }

  if (staff.lockUntil !== null && staff.lockUntil.getTime() > Date.now()) {
    await bcrypt.compare(input.password, DUMMY_BCRYPT_HASH);
    await AuditService.recordSafe({
      actorId: staff.id,
      actorRole: staff.role,
      action: 'AUTH_LOGIN_FAILURE',
      resource: 'auth',
      resourceId: staff.id,
      status: 'FAILURE',
      ip: context.ip ?? null,
      userAgent: context.userAgent ?? null,
      metadata: {
        reason: 'ACCOUNT_LOCKED',
      },
    });
    throw TryError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  const passwordValid = await bcrypt.compare(input.password, staff.passwordHash);
  if (!passwordValid) {
    const lockState = await StaffService.recordFailedLogin(staff.id);
    await AuditService.recordSafe({
      actorId: staff.id,
      actorRole: staff.role,
      action: 'AUTH_LOGIN_FAILURE',
      resource: 'auth',
      resourceId: staff.id,
      status: 'FAILURE',
      ip: context.ip ?? null,
      userAgent: context.userAgent ?? null,
      metadata: {
        reason: 'INVALID_PASSWORD',
        failedLoginAttempts: lockState.failedLoginAttempts,
        locked: lockState.isLocked,
      },
    });
    throw TryError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  const familyId = generateOpaqueToken(16);
  const access = signAccessToken(staff.id, staff.role);
  const refresh = signRefreshToken(staff.id, familyId);

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await RefreshTokenModel.create(
        [
          {
            staffId: new Types.ObjectId(staff.id),
            familyId,
            tokenHash: refresh.tokenHash,
            expiresAt: refresh.expiresAt,
            ip: context.ip ?? null,
            userAgent: context.userAgent ?? null,
          },
        ],
        { session },
      );

      await AuditService.record({
        actorId: staff.id,
        actorRole: staff.role,
        action: 'AUTH_LOGIN_SUCCESS',
        resource: 'auth',
        resourceId: staff.id,
        status: 'SUCCESS',
        ip: context.ip ?? null,
        userAgent: context.userAgent ?? null,
        metadata: {
          familyId,
        },
        session,
      });
    });
  }
  finally
  {
    await session.endSession();
  }

  await StaffService.recordSuccessfulLogin(staff.id);
  const refreshedStaff = await StaffService.findByIdForAuth(staff.id);

  return {
    accessToken: access.token,
    refreshToken: refresh.token,
    accessMaxAgeMs: access.maxAgeMs,
    refreshMaxAgeMs: refresh.maxAgeMs,
    user: toAuthUserProfile(refreshedStaff ?? staff),
  };
}

/**
 * Rotates a refresh token, detecting token reuse (revoking the entire token family)
 * and rejecting tokens created prior to staff.sessionsValidAfter.
 */
export async function refresh(
  rawRefreshToken: string | undefined,
  context: AuditRequestContext = {},
): Promise<AuthSessionResult> {
  if (!rawRefreshToken) {
    throw TryError('Refresh token is required', 401, 'INVALID_REFRESH_TOKEN');
  }

  verifyRefreshTokenJwt(rawRefreshToken);
  const tokenHash = hashToken(rawRefreshToken);
  const existing = await RefreshTokenModel.findOne({ tokenHash }).lean();

  if (!existing) {
    throw TryError('Invalid refresh token', 401, 'INVALID_REFRESH_TOKEN');
  }

  if (existing.revokedAt !== null || existing.replacedByTokenHash !== null) {
    const withinGraceWindow =
      existing.revokedReason === 'ROTATED' &&
      existing.revokedAt !== null &&
      Date.now() - existing.revokedAt.getTime() < REFRESH_ROTATION_GRACE_WINDOW_MS;

    if (withinGraceWindow) {
      throw TryError('Refresh token already rotated', 401, 'REFRESH_TOKEN_ROTATED');
    }

    await revokeTokenFamily(existing.familyId, 'TOKEN_REUSE_DETECTED');
    await AuditService.recordSafe({
      actorId: existing.staffId,
      action: 'AUTH_TOKEN_REFRESH',
      resource: 'auth',
      resourceId: existing.staffId.toString(),
      status: 'FAILURE',
      ip: context.ip ?? null,
      userAgent: context.userAgent ?? null,
      metadata: {
        familyId: existing.familyId,
        reason: 'TOKEN_REUSE_DETECTED',
      },
    });
    throw TryError('Refresh token reuse detected', 401, 'REFRESH_TOKEN_REUSED');
  }

  if (existing.expiresAt.getTime() <= Date.now()) {
    throw TryError('Refresh token expired', 401, 'REFRESH_TOKEN_EXPIRED');
  }

  const staff = await StaffService.findByIdForAuth(existing.staffId.toString());
  if (!staff) {
    await revokeTokenFamily(existing.familyId, 'STAFF_NOT_FOUND');
    throw TryError('Authentication failed', 401, 'UNAUTHORIZED');
  }
  if (!staff.isActive) {
    await revokeTokenFamily(existing.familyId, 'ACCOUNT_DISABLED');
    throw TryError('Account is disabled', 403, 'ACCOUNT_DISABLED');
  }

  if (existing.createdAt.getTime() < staff.sessionsValidAfter.getTime()) {
    await revokeTokenFamily(existing.familyId, 'SESSION_INVALIDATED');
    throw TryError('Session has been invalidated, please log in again', 401, 'SESSION_INVALIDATED');
  }

  const nextAccess = signAccessToken(staff.id, staff.role);
  const nextRefresh = signRefreshToken(staff.id, existing.familyId);

  let reuseRaceDetected = false;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const rotated = await RefreshTokenModel.findOneAndUpdate(
        {
          _id: existing._id,
          revokedAt: null,
          replacedByTokenHash: null,
        },
        {
          $set: {
            revokedAt: new Date(),
            replacedByTokenHash: nextRefresh.tokenHash,
            revokedReason: 'ROTATED',
          },
        },
        { session, returnDocument: 'after' },
      );

      if (!rotated) {
        reuseRaceDetected = true;
        return;
      }

      await RefreshTokenModel.create(
        [
          {
            staffId: existing.staffId,
            familyId: existing.familyId,
            tokenHash: nextRefresh.tokenHash,
            expiresAt: nextRefresh.expiresAt,
            ip: context.ip ?? null,
            userAgent: context.userAgent ?? null,
          },
        ],
        { session },
      );

      await AuditService.record({
        actorId: staff.id,
        actorRole: staff.role,
        action: 'AUTH_TOKEN_REFRESH',
        resource: 'auth',
        resourceId: staff.id,
        status: 'SUCCESS',
        ip: context.ip ?? null,
        userAgent: context.userAgent ?? null,
        metadata: {
          familyId: existing.familyId,
        },
        session,
      });
    });
  }
  finally
  {
    await session.endSession();
  }

  if (reuseRaceDetected) {
    throw TryError('Refresh token already rotated', 401, 'REFRESH_TOKEN_ROTATED');
  }

  return {
    accessToken: nextAccess.token,
    refreshToken: nextRefresh.token,
    accessMaxAgeMs: nextAccess.maxAgeMs,
    refreshMaxAgeMs: nextRefresh.maxAgeMs,
    user: toAuthUserProfile(staff),
  };
}

/**
 * Revokes the refresh token family on logout even when the access token has expired.
 */
export async function logout(
  rawRefreshToken: string | undefined,
  context: AuditRequestContext = {},
): Promise<void> {
  if (!rawRefreshToken) {
    return;
  }

  const tokenHash = hashToken(rawRefreshToken);
  const tokenDoc = await RefreshTokenModel.findOne({ tokenHash }).lean();

  if (!tokenDoc) {
    return;
  }

  await revokeTokenFamily(tokenDoc.familyId, 'LOGOUT');
  await AuditService.recordSafe({
    actorId: tokenDoc.staffId,
    action: 'AUTH_LOGOUT',
    resource: 'auth',
    resourceId: tokenDoc.staffId.toString(),
    status: 'SUCCESS',
    ip: context.ip ?? null,
    userAgent: context.userAgent ?? null,
    metadata: {
      familyId: tokenDoc.familyId,
    },
  });
}

/**
 * Generates a single-use expiring password reset token and logs the reset link in development only.
 * Always returns the same generic message to prevent email enumeration.
 */
export async function forgotPassword(
  email: string,
  context: AuditRequestContext = {},
): Promise<{ message: string }> {
  const normalizedEmail = email.trim().toLowerCase();
  const staff = await StaffService.findByEmailForAuth(normalizedEmail);

  if (staff && staff.isActive) {
    const rawResetToken = generateOpaqueToken(32);
    const tokenHash = hashToken(rawResetToken);
    const staffObjectId = new Types.ObjectId(staff.id);

    await PasswordResetTokenModel.updateMany(
      { staffId: staffObjectId, usedAt: null },
      { $set: { usedAt: new Date() } },
    );

    await PasswordResetTokenModel.create({
      staffId: staffObjectId,
      tokenHash,
      expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
    });

    if ((process.env['NODE_ENV'] ?? env.NODE_ENV) === 'development') {
      const resetLink = `${env.CLIENT_URL}/reset-password?token=${rawResetToken}`;
      logger.info({ email: staff.email, resetLink }, 'Development password reset link generated');
    }

    await AuditService.recordSafe({
      actorId: staff.id,
      actorRole: staff.role,
      action: 'AUTH_FORGOT_PASSWORD_REQUESTED',
      resource: 'auth',
      resourceId: staff.id,
      status: 'SUCCESS',
      ip: context.ip ?? null,
      userAgent: context.userAgent ?? null,
    });
  }

  return {
    message: 'If an account with that email exists, a password reset link has been sent.',
  };
}

/**
 * Redeems a single-use password reset token, updates the password, and revokes all active sessions.
 */
export async function resetPassword(
  rawToken: string,
  newPassword: string,
  context: AuditRequestContext = {},
): Promise<void> {
  const tokenHash = hashToken(rawToken);

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const resetDoc = await PasswordResetTokenModel.findOneAndUpdate(
        {
          tokenHash,
          usedAt: null,
          expiresAt: { $gt: new Date() },
        },
        { $set: { usedAt: new Date() } },
        { session, returnDocument: 'after' },
      );

      if (!resetDoc) {
        throw TryError('Invalid or expired password reset token', 400, 'INVALID_RESET_TOKEN');
      }

      await PasswordResetTokenModel.updateMany(
        {
          staffId: resetDoc.staffId,
          _id: { $ne: resetDoc._id },
          usedAt: null,
        },
        { $set: { usedAt: new Date() } },
        { session },
      );

      const staff = await StaffService.setPasswordFromReset(
        resetDoc.staffId.toString(),
        newPassword,
        session,
      );

      await RefreshTokenModel.updateMany(
        { staffId: resetDoc.staffId, revokedAt: null },
        { $set: { revokedAt: new Date(), revokedReason: 'PASSWORD_RESET' } },
        { session },
      );

      await AuditService.record({
        actorId: staff.id,
        actorRole: staff.role,
        action: 'AUTH_PASSWORD_RESET_COMPLETED',
        resource: 'auth',
        resourceId: staff.id,
        status: 'SUCCESS',
        ip: context.ip ?? null,
        userAgent: context.userAgent ?? null,
        session,
      });
    });
  }
  finally
  {
    await session.endSession();
  }
}

/**
 * Changes the authenticated staff member's own password, revokes all prior sessions,
 * and issues a fresh session token pair for the current client.
 */
export async function changePassword(
  staffId: string,
  currentPassword: string,
  newPassword: string,
  context: AuditRequestContext = {},
): Promise<AuthSessionResult> {
  await StaffService.changeOwnPassword(staffId, currentPassword, newPassword, context);
  const staffObjectId = new Types.ObjectId(staffId);

  await RefreshTokenModel.updateMany(
    { staffId: staffObjectId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: 'PASSWORD_CHANGED' } },
  );

  const staff = await StaffService.findByIdForAuth(staffId);
  if (!staff) {
    throw TryError('Authentication failed', 401, 'UNAUTHORIZED');
  }

  const familyId = generateOpaqueToken(16);
  const access = signAccessToken(staff.id, staff.role);
  const refresh = signRefreshToken(staff.id, familyId);

  await RefreshTokenModel.create({
    staffId: staffObjectId,
    familyId,
    tokenHash: refresh.tokenHash,
    expiresAt: refresh.expiresAt,
    ip: context.ip ?? null,
    userAgent: context.userAgent ?? null,
  });

  return {
    accessToken: access.token,
    refreshToken: refresh.token,
    accessMaxAgeMs: access.maxAgeMs,
    refreshMaxAgeMs: refresh.maxAgeMs,
    user: toAuthUserProfile(staff),
  };
}

/**
 * Returns the live authenticated staff profile and effective Sprint 1 permissions.
 */
export async function getMe(staffId: string): Promise<AuthUserProfile> {
  const staff = await StaffService.findByIdForAuth(staffId);
  if (!staff) {
    throw TryError('Authentication failed', 401, 'UNAUTHORIZED');
  }
  if (!staff.isActive) {
    throw TryError('Account is disabled', 403, 'ACCOUNT_DISABLED');
  }
  return toAuthUserProfile(staff);
}
