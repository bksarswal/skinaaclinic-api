import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import bcrypt from 'bcrypt';
import cookieParser from 'cookie-parser';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { env } from '../src/config/env.js';
import { AuditLogModel } from '../src/modules/audit/audit.model.js';
import { authenticate, authorize, getAuthStaff } from '../src/modules/auth/auth.middleware.js';
import {
  PasswordResetTokenModel,
  RefreshTokenModel,
} from '../src/modules/auth/auth.model.js';
import {
  ROLE_PERMISSIONS,
  hasPermission,
} from '../src/modules/auth/auth.permissions.js';
import * as AuthService from '../src/modules/auth/auth.service.js';
import { StaffModel } from '../src/modules/staff/staff.model.js';
import * as StaffService from '../src/modules/staff/staff.service.js';
import type { StaffActor, StaffFullView } from '../src/modules/staff/staff.types.js';
import { hashToken } from '../src/utils/crypto.js';
import { errorHandler } from '../src/utils/error.js';
import { logger } from '../src/utils/logger.js';
import { sendSuccess } from '../src/utils/response.js';

describe('Auth Core (permissions, model, service, middleware)', () => {
  let replSet: MongoMemoryReplSet;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replSet.getUri());
    await Promise.all([
      StaffModel.init(),
      RefreshTokenModel.init(),
      PasswordResetTokenModel.init(),
      AuditLogModel.init(),
    ]);
  }, 120_000);

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all([
      StaffModel.deleteMany({}),
      RefreshTokenModel.deleteMany({}),
      PasswordResetTokenModel.deleteMany({}),
      AuditLogModel.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await replSet.stop();
  }, 30_000);

  async function seedStaff(): Promise<{
    owner: StaffFullView;
    ownerActor: StaffActor;
    receptionist: StaffFullView;
    accountant: StaffFullView;
  }> {
    const owner = await StaffService.create(
      {
        fullName: 'Dr. Owner',
        email: 'owner@skinaaclinic.com',
        phone: '9876543210',
        temporaryPassword: 'OwnerPass123!',
        role: 'OWNER',
      },
      null,
    );
    const ownerActor: StaffActor = { id: owner.id, role: 'OWNER' };

    const receptionist = await StaffService.create(
      {
        fullName: 'Riya Rec',
        email: 'riya@skinaaclinic.com',
        phone: '9876543211',
        temporaryPassword: 'TempPass123!',
        role: 'RECEPTIONIST',
      },
      ownerActor,
    );

    const accountant = await StaffService.create(
      {
        fullName: 'Amit Acc',
        email: 'amit@skinaaclinic.com',
        phone: '9876543212',
        temporaryPassword: 'TempPass123!',
        role: 'ACCOUNTANT',
      },
      ownerActor,
    );

    return { owner, ownerActor, receptionist, accountant };
  }

  function createTestApp() {
    const testApp = express();
    testApp.use(express.json());
    testApp.use(cookieParser());

    testApp.get('/me', authenticate, (req, res) => {
      void req;
      const auth = getAuthStaff(res);
      return sendSuccess(res, { statusCode: 200, message: 'OK', data: auth });
    });

    testApp.post('/change-password', authenticate, async (req, res) => {
      const auth = getAuthStaff(res);
      const body = req.body as { currentPassword: string; newPassword: string };
      const session = await AuthService.changePassword(auth.id, body.currentPassword, body.newPassword);
      return sendSuccess(res, { statusCode: 200, message: 'Password changed', data: session.user });
    });

    // Logout deliberately omits authenticate so it works even with an expired access token.
    testApp.post('/logout', async (req, res) => {
      const cookies = req.cookies as Record<string, unknown> | undefined;
      const refreshToken =
        typeof cookies?.['refreshToken'] === 'string'
          ? cookies['refreshToken']
          : (req.body as { refreshToken?: string } | undefined)?.refreshToken;
      await AuthService.logout(refreshToken);
      return sendSuccess(res, { statusCode: 200, message: 'Logged out' });
    });

    testApp.get('/staff', authenticate, authorize('staff', 'read'), (_req, res) => {
      const auth = getAuthStaff(res);
      return sendSuccess(res, { statusCode: 200, message: 'Staff list', data: { role: auth.role } });
    });

    testApp.get('/audit', authenticate, authorize('audit', 'read'), (_req, res) => {
      const auth = getAuthStaff(res);
      return sendSuccess(res, { statusCode: 200, message: 'Audit logs', data: { role: auth.role } });
    });

    testApp.get('/leaves', authenticate, authorize('leaves', 'read'), (_req, res) => {
      return sendSuccess(res, { statusCode: 200, message: 'Leaves' });
    });

    testApp.use(errorHandler);
    return testApp;
  }

  describe('RBAC permissions matrix', () => {
    it('defines Sprint 1 resources only (staff, leaves, audit) across all 6 roles', () => {
      expect(Object.keys(ROLE_PERMISSIONS.OWNER).sort()).toEqual(['audit', 'leaves', 'staff']);
      expect(hasPermission('OWNER', 'audit', 'read')).toBe(true);
      expect(hasPermission('ADMIN', 'staff', 'reset_password')).toBe(true);
      expect(hasPermission('RECEPTIONIST', 'staff', 'read')).toBe(true);
      expect(hasPermission('RECEPTIONIST', 'leaves', 'read')).toBe(false);
      expect(hasPermission('DOCTOR', 'leaves', 'read')).toBe(true);
      expect(hasPermission('DOCTOR', 'leaves', 'create')).toBe(false);
      expect(hasPermission('TELECALLER', 'staff', 'read')).toBe(true);
      expect(hasPermission('ACCOUNTANT', 'staff', 'read')).toBe(false);
      expect(hasPermission('ACCOUNTANT', 'audit', 'read')).toBe(false);
    });
  });

  describe('login, lockout, and audit', () => {
    it('logs in valid staff, hashes refresh token in DB, and runs dummy bcrypt compare for unknown email', async () => {
      await seedStaff();

      const loginResult = await AuthService.login({
        email: 'owner@skinaaclinic.com',
        password: 'OwnerPass123!',
        context: { ip: '127.0.0.1', userAgent: 'vitest' },
      });

      expect(loginResult.accessToken).toBeTruthy();
      expect(loginResult.refreshToken).toBeTruthy();
      expect(loginResult.user.role).toBe('OWNER');
      expect(loginResult.user.permissions.audit).toEqual(['read']);

      const storedRefresh = await RefreshTokenModel.findOne({
        tokenHash: hashToken(loginResult.refreshToken),
      }).lean();
      expect(storedRefresh).not.toBeNull();
      expect(storedRefresh?.revokedAt).toBeNull();

      const compareSpy = vi.spyOn(bcrypt, 'compare');
      await expect(
        AuthService.login({ email: 'nobody@skinaaclinic.com', password: 'AnyPassword1!' }),
      ).rejects.toMatchObject({
        status: 401,
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password',
      });
      expect(compareSpy).toHaveBeenCalledTimes(1);
    });

    it('uses identical generic error for locked account and wrong password', async () => {
      await seedStaff();

      let wrongError: unknown;
      for (let i = 0; i < 5; i += 1) {
        try {
          await AuthService.login({
            email: 'riya@skinaaclinic.com',
            password: 'WrongPassword!',
          });
        }
        catch (err: unknown)
        {
          wrongError = err;
        }
      }

      // Now locked: even with the correct password, response matches wrong-password error
      let lockedError: unknown;
      try {
        await AuthService.login({
          email: 'riya@skinaaclinic.com',
          password: 'TempPass123!',
        });
      }
      catch (err: unknown)
      {
        lockedError = err;
      }

      expect(wrongError).toMatchObject({
        status: 401,
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password',
      });
      expect(lockedError).toMatchObject({
        status: 401,
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password',
      });

      const failureAudits = await AuditLogModel.find({ action: 'AUTH_LOGIN_FAILURE' }).lean();
      expect(failureAudits.length).toBeGreaterThan(0);
      const serialized = JSON.stringify(failureAudits);
      expect(serialized).not.toContain('WrongPassword!');
      expect(serialized).not.toContain('TempPass123!');
      for (const audit of failureAudits) {
        expect(audit.metadata).not.toHaveProperty('password');
      }
    });

    it('pins HS256 and rejects cross-token usage (refresh as access and access as refresh)', async () => {
      const { owner } = await seedStaff();
      const session = await AuthService.login({
        email: 'owner@skinaaclinic.com',
        password: 'OwnerPass123!',
      });

      // Refresh token rejected as access token
      expect(() => AuthService.verifyAccessToken(session.refreshToken)).toThrowError(
        'Invalid access token',
      );

      // Access token rejected as refresh token
      await expect(AuthService.refresh(session.accessToken)).rejects.toMatchObject({
        status: 401,
        code: 'INVALID_REFRESH_TOKEN',
      });

      // Access token signed with refresh secret is rejected
      const crossSigned = jwt.sign(
        { sub: owner.id, role: 'OWNER', type: 'access' },
        env.JWT_REFRESH_SECRET,
        { algorithm: 'HS256', expiresIn: '5m' },
      );
      expect(() => AuthService.verifyAccessToken(crossSigned)).toThrowError('Invalid access token');

      // Unsigned alg=none token is rejected
      const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(
        JSON.stringify({ sub: owner.id, role: 'OWNER', type: 'access' }),
      ).toString('base64url');
      expect(() => AuthService.verifyAccessToken(`${header}.${payload}.`)).toThrowError(
        'Invalid access token',
      );
    });
  });

  describe('refresh token rotation, grace window, reuse detection, and sessionsValidAfter', () => {
    it('allows 10s grace window without revoking family, and revokes family + logs TOKEN_REUSE_DETECTED after 10s', async () => {
      await seedStaff();

      const session1 = await AuthService.login({
        email: 'owner@skinaaclinic.com',
        password: 'OwnerPass123!',
      });

      const session2 = await AuthService.refresh(session1.refreshToken);
      expect(session2.refreshToken).not.toBe(session1.refreshToken);

      // Within 10s grace window: replaying session1 returns 401, but does NOT revoke session2
      await expect(AuthService.refresh(session1.refreshToken)).rejects.toMatchObject({
        status: 401,
        code: 'REFRESH_TOKEN_ROTATED',
      });

      const session3 = await AuthService.refresh(session2.refreshToken);
      expect(session3.refreshToken).not.toBe(session2.refreshToken);

      // Move session1's revokedAt outside the 10s grace window
      await RefreshTokenModel.updateOne(
        { tokenHash: hashToken(session1.refreshToken) },
        { $set: { revokedAt: new Date(Date.now() - 15_000) } },
      );

      // Reuse after grace window revokes the entire family and logs TOKEN_REUSE_DETECTED
      await expect(AuthService.refresh(session1.refreshToken)).rejects.toMatchObject({
        status: 401,
        code: 'REFRESH_TOKEN_REUSED',
      });

      await expect(AuthService.refresh(session3.refreshToken)).rejects.toMatchObject({
        status: 401,
        code: 'REFRESH_TOKEN_REUSED',
      });

      const reuseAudit = await AuditLogModel.findOne({
        action: 'AUTH_TOKEN_REFRESH',
        status: 'FAILURE',
      }).lean();
      expect(reuseAudit?.metadata).toMatchObject({
        reason: 'TOKEN_REUSE_DETECTED',
      });
    });

    it('changePassword revokes other sessions and issues a fresh token pair clearing mustChangePassword', async () => {
      await seedStaff();

      const deviceA = await AuthService.login({
        email: 'riya@skinaaclinic.com',
        password: 'TempPass123!',
      });
      const deviceB = await AuthService.login({
        email: 'riya@skinaaclinic.com',
        password: 'TempPass123!',
      });
      expect(deviceA.user.mustChangePassword).toBe(true);

      const changed = await AuthService.changePassword(
        deviceA.user.id,
        'TempPass123!',
        'MyFreshPass123!',
      );
      expect(changed.user.mustChangePassword).toBe(false);
      expect(changed.accessToken).toBeTruthy();
      expect(changed.refreshToken).not.toBe(deviceA.refreshToken);

      // Other session (deviceB) and old deviceA token are revoked; fresh token works
      await expect(AuthService.refresh(deviceB.refreshToken)).rejects.toMatchObject({
        status: 401,
      });
      const refreshedNew = await AuthService.refresh(changed.refreshToken);
      expect(refreshedNew.user.mustChangePassword).toBe(false);
    });

    it('rejects refresh tokens created before sessionsValidAfter (role change)', async () => {
      const { ownerActor, receptionist } = await seedStaff();

      const session = await AuthService.login({
        email: 'riya@skinaaclinic.com',
        password: 'TempPass123!',
      });

      await StaffService.update(receptionist.id, { role: 'TELECALLER' }, ownerActor);

      await expect(AuthService.refresh(session.refreshToken)).rejects.toMatchObject({
        status: 401,
        code: 'SESSION_INVALIDATED',
      });
    });
  });

  describe('forgotPassword and resetPassword', () => {
    it('returns uniform response, logs link in development only, and enforces single-use reset token', async () => {
      const { receptionist } = await seedStaff();
      const infoSpy = vi.spyOn(logger, 'info');
      const originalNodeEnv = process.env['NODE_ENV'];

      try {
        // Non-development (test/production) must NOT log reset link
        process.env['NODE_ENV'] = 'production';
        const unknownRes = await AuthService.forgotPassword('unknown@skinaaclinic.com');
        const knownProdRes = await AuthService.forgotPassword(receptionist.email);
        expect(unknownRes).toEqual(knownProdRes);
        expect(infoSpy).not.toHaveBeenCalled();

        // Development logs the reset link
        process.env['NODE_ENV'] = 'development';
        await AuthService.forgotPassword(receptionist.email);
        expect(infoSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            email: receptionist.email,
            resetLink: expect.stringContaining('/reset-password?token='),
          }),
          'Development password reset link generated',
        );

        const logArgs = infoSpy.mock.calls[0]?.[0] as { resetLink: string };
        const rawToken1 = new URL(logArgs.resetLink).searchParams.get('token')!;

        // Create a second pending reset token directly to verify redeeming one invalidates all others
        const rawToken2 = 'second_pending_reset_token_hex_sample';
        await PasswordResetTokenModel.create({
          staffId: receptionist.id,
          tokenHash: hashToken(rawToken2),
          expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        });

        await AuthService.resetPassword(rawToken1, 'BrandNewPass123!');

        // Reusing single-use token or any other pending reset token fails
        await expect(
          AuthService.resetPassword(rawToken1, 'AnotherPass123!'),
        ).rejects.toMatchObject({
          status: 400,
          code: 'INVALID_RESET_TOKEN',
        });
        await expect(
          AuthService.resetPassword(rawToken2, 'AnotherPass123!'),
        ).rejects.toMatchObject({
          status: 400,
          code: 'INVALID_RESET_TOKEN',
        });

        // Login with new password works and mustChangePassword is false
        const loginAfterReset = await AuthService.login({
          email: receptionist.email,
          password: 'BrandNewPass123!',
        });
        expect(loginAfterReset.user.mustChangePassword).toBe(false);
      }
      finally
      {
        process.env['NODE_ENV'] = originalNodeEnv;
      }
    });
  });

  describe('authenticate & authorize middleware (Express test app)', () => {
    it('enforces mustChangePassword on protected routes while allowing me, change-password, and logout', async () => {
      await seedStaff();
      const testApp = createTestApp();

      const loginRes = await AuthService.login({
        email: 'riya@skinaaclinic.com',
        password: 'TempPass123!',
      });
      expect(loginRes.user.mustChangePassword).toBe(true);

      // Blocked while mustChangePassword=true (tested with cookie)
      const blockedStaff = await request(testApp)
        .get('/staff')
        .set('Cookie', [`accessToken=${loginRes.accessToken}`]);
      expect(blockedStaff.status).toBe(403);
      expect(blockedStaff.body.code).toBe('PASSWORD_CHANGE_REQUIRED');

      // /me is allowed (tested with Authorization Bearer header)
      const meRes = await request(testApp)
        .get('/me')
        .set('Authorization', `Bearer ${loginRes.accessToken}`);
      expect(meRes.status).toBe(200);
      expect(meRes.body.data.mustChangePassword).toBe(true);

      // /change-password is allowed
      const changeRes = await request(testApp)
        .post('/change-password')
        .set('Authorization', `Bearer ${loginRes.accessToken}`)
        .send({ currentPassword: 'TempPass123!', newPassword: 'NewRecPass123!' });
      expect(changeRes.status).toBe(200);

      // Now /staff succeeds with the same token because live DB shows mustChangePassword=false
      const allowedStaff = await request(testApp)
        .get('/staff')
        .set('Authorization', `Bearer ${loginRes.accessToken}`);
      expect(allowedStaff.status).toBe(200);
    });

    it('uses live DB role for authorize without re-login and rejects deactivated/deleted users immediately', async () => {
      const { ownerActor, receptionist } = await seedStaff();
      const testApp = createTestApp();

      // Clear mustChangePassword first
      await StaffService.changeOwnPassword(receptionist.id, 'TempPass123!', 'RecPass123!');
      const loginRes = await AuthService.login({
        email: 'riya@skinaaclinic.com',
        password: 'RecPass123!',
      });

      // Initially RECEPTIONIST cannot read audit logs
      const beforePromote = await request(testApp)
        .get('/audit')
        .set('Authorization', `Bearer ${loginRes.accessToken}`);
      expect(beforePromote.status).toBe(403);
      expect(beforePromote.body.code).toBe('FORBIDDEN');

      // Promote to ADMIN in DB — existing token has role='RECEPTIONIST' in JWT, but DB has 'ADMIN'
      await StaffService.update(receptionist.id, { role: 'ADMIN' }, ownerActor);

      const afterPromote = await request(testApp)
        .get('/audit')
        .set('Authorization', `Bearer ${loginRes.accessToken}`);
      expect(afterPromote.status).toBe(200);
      expect(afterPromote.body.data.role).toBe('ADMIN');

      // Deactivate user in DB — existing token is immediately rejected
      await StaffService.update(receptionist.id, { isActive: false }, ownerActor);
      const afterDeactivate = await request(testApp)
        .get('/staff')
        .set('Authorization', `Bearer ${loginRes.accessToken}`);
      expect(afterDeactivate.status).toBe(403);
      expect(afterDeactivate.body.code).toBe('ACCOUNT_DISABLED');

      // Soft delete user in DB — existing token is immediately rejected with 401
      await StaffService.softDelete(receptionist.id, ownerActor);
      const afterDelete = await request(testApp)
        .get('/staff')
        .set('Authorization', `Bearer ${loginRes.accessToken}`);
      expect(afterDelete.status).toBe(401);
      expect(afterDelete.body.code).toBe('UNAUTHORIZED');
    });

    it('allows logout with refresh token even when the access token has expired', async () => {
      const { owner } = await seedStaff();
      const testApp = createTestApp();

      const loginRes = await AuthService.login({
        email: 'owner@skinaaclinic.com',
        password: 'OwnerPass123!',
      });

      const expiredAccessToken = jwt.sign(
        { sub: owner.id, role: 'OWNER', type: 'access' },
        env.JWT_ACCESS_SECRET,
        { expiresIn: -10 },
      );

      // Expired access token is rejected on protected routes
      const meExpired = await request(testApp)
        .get('/me')
        .set('Authorization', `Bearer ${expiredAccessToken}`);
      expect(meExpired.status).toBe(401);
      expect(meExpired.body.code).toBe('TOKEN_EXPIRED');

      // Logout still succeeds using refreshToken cookie even with expired access token
      const logoutRes = await request(testApp)
        .post('/logout')
        .set('Authorization', `Bearer ${expiredAccessToken}`)
        .set('Cookie', [`refreshToken=${loginRes.refreshToken}`]);
      expect(logoutRes.status).toBe(200);

      // Refresh token is now revoked
      await expect(AuthService.refresh(loginRes.refreshToken)).rejects.toMatchObject({
        status: 401,
        code: 'REFRESH_TOKEN_REUSED',
      });
    });
  });
});
