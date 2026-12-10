import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { app } from '../src/app.js';
import { env } from '../src/config/env.js';
import { AuditLogModel } from '../src/modules/audit/audit.model.js';
import {
  PasswordResetTokenModel,
  RefreshTokenModel,
} from '../src/modules/auth/auth.model.js';
import { StaffModel } from '../src/modules/staff/staff.model.js';
import * as StaffService from '../src/modules/staff/staff.service.js';
import { hashToken } from '../src/utils/crypto.js';
import { CSRF_HEADER_NAME, CSRF_HEADER_VALUE } from '../src/utils/csrf.js';
import { logger } from '../src/utils/logger.js';

function getSetCookies(headers: Record<string, unknown>): string[] {
  const raw = headers['set-cookie'];
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === 'string');
  }
  if (typeof raw === 'string') {
    return [raw];
  }
  return [];
}

function extractCookieValue(setCookies: string[], name: string): string {
  const match = setCookies.find((cookie) => cookie.startsWith(`${name}=`));
  if (!match) {
    throw new Error(`Cookie ${name} not found in Set-Cookie headers`);
  }
  return match.split(';')[0]!.slice(name.length + 1);
}

describe('Auth API Integration (/api/v1/auth)', () => {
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

  async function createOwner() {
    return StaffService.create(
      {
        fullName: 'Dr. Owner',
        email: 'owner@skinaaclinic.com',
        phone: '9876543210',
        temporaryPassword: 'TempOwner123!',
        role: 'OWNER',
      },
      null,
    );
  }

  it('completes full cookie auth lifecycle: login -> change-password -> me -> refresh -> old rejected -> logout clears cookies', async () => {
    await createOwner();
    const agent = request.agent(app);

    // 1. Login sets httpOnly cookies and returns user without tokens in JSON body
    const loginRes = await agent
      .post('/api/v1/auth/login')
      .send({ email: 'owner@skinaaclinic.com', password: 'TempOwner123!' });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.success).toBe(true);
    expect(loginRes.body.data.user.email).toBe('owner@skinaaclinic.com');
    expect(loginRes.body.data.user.mustChangePassword).toBe(true);
    expect(loginRes.body.data).not.toHaveProperty('accessToken');
    expect(loginRes.body.data).not.toHaveProperty('refreshToken');

    const loginCookies = getSetCookies(loginRes.headers);
    const accessCookieHeader = loginCookies.find((c) => c.startsWith('accessToken='))!;
    const refreshCookieHeader = loginCookies.find((c) => c.startsWith('refreshToken='))!;
    expect(accessCookieHeader).toContain('HttpOnly');
    expect(accessCookieHeader).toContain('Path=/');
    expect(accessCookieHeader).toContain('SameSite=Lax');
    expect(accessCookieHeader).toContain('Max-Age=900');
    expect(refreshCookieHeader).toContain('HttpOnly');
    expect(refreshCookieHeader).toContain('Path=/api/v1/auth');
    expect(refreshCookieHeader).toContain('SameSite=Lax');
    expect(refreshCookieHeader).toContain('Max-Age=604800');

    const initialRefreshValue = extractCookieValue(loginCookies, 'refreshToken');

    // 2. /me works while mustChangePassword is true and leaks no internal fields
    const meRes = await agent.get('/api/v1/auth/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.user.mustChangePassword).toBe(true);
    expect(meRes.body.data.user).not.toHaveProperty('passwordHash');
    expect(meRes.body.data.user).not.toHaveProperty('failedLoginAttempts');
    expect(meRes.body.data.user).not.toHaveProperty('lockUntil');
    expect(meRes.body.data.user).not.toHaveProperty('concurrencyVersion');

    // 3. /change-password requires CSRF header, clears mustChangePassword, and rotates cookies
    const csrfBlocked = await agent
      .post('/api/v1/auth/change-password')
      .send({ currentPassword: 'TempOwner123!', newPassword: 'FinalOwner123!' });
    expect(csrfBlocked.status).toBe(403);
    expect(csrfBlocked.body.code).toBe('CSRF_VALIDATION_FAILED');

    const changeRes = await agent
      .post('/api/v1/auth/change-password')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({ currentPassword: 'TempOwner123!', newPassword: 'FinalOwner123!' });
    expect(changeRes.status).toBe(200);
    expect(changeRes.body.data.user.mustChangePassword).toBe(false);
    expect(changeRes.body.data).not.toHaveProperty('accessToken');

    const afterChangeRefresh = extractCookieValue(
      getSetCookies(changeRes.headers),
      'refreshToken',
    );
    expect(afterChangeRefresh).not.toBe(initialRefreshValue);

    // 4. /refresh rotates refresh token and rejects old refresh token
    const refreshRes = await agent
      .post('/api/v1/auth/refresh')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE);
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.data.user.email).toBe('owner@skinaaclinic.com');
    expect(refreshRes.body.data).not.toHaveProperty('accessToken');
    expect(refreshRes.body.data).not.toHaveProperty('refreshToken');

    const rotatedRefreshValue = extractCookieValue(
      getSetCookies(refreshRes.headers),
      'refreshToken',
    );
    expect(rotatedRefreshValue).not.toBe(afterChangeRefresh);

    const oldRefreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .set('Cookie', [`refreshToken=${afterChangeRefresh}`]);
    expect(oldRefreshRes.status).toBe(401);
    expect(oldRefreshRes.body.success).toBe(false);

    // 5. /logout works even if accessToken is expired and clears both cookies with matching options
    const expiredAccess = jwt.sign(
      { sub: loginRes.body.data.user.id as string, role: 'OWNER', type: 'access' },
      env.JWT_ACCESS_SECRET,
      { algorithm: 'HS256', expiresIn: -10 },
    );

    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .set('Cookie', [
        `accessToken=${expiredAccess}`,
        `refreshToken=${rotatedRefreshValue}`,
      ]);
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body).toEqual({
      success: true,
      message: 'Logout successful',
    });

    const clearedCookies = getSetCookies(logoutRes.headers);
    const clearedAccess = clearedCookies.find((c) => c.startsWith('accessToken='))!;
    const clearedRefresh = clearedCookies.find((c) => c.startsWith('refreshToken='))!;
    expect(clearedAccess).toContain('Path=/');
    expect(clearedAccess).toContain('HttpOnly');
    expect(clearedAccess).toContain('SameSite=Lax');
    expect(clearedAccess).toMatch(/Expires=Thu, 01 Jan 1970|Max-Age=0/);
    expect(clearedRefresh).toContain('Path=/api/v1/auth');
    expect(clearedRefresh).toContain('HttpOnly');
    expect(clearedRefresh).toContain('SameSite=Lax');
    expect(clearedRefresh).toMatch(/Expires=Thu, 01 Jan 1970|Max-Age=0/);

    // Subsequent refresh with revoked token fails
    const postLogoutRefresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .set('Cookie', [`refreshToken=${rotatedRefreshValue}`]);
    expect(postLogoutRefresh.status).toBe(401);
  });

  it('sets Secure cookies in production and supports forgot-password -> reset-password flow', async () => {
    await createOwner();
    const originalNodeEnv = process.env['NODE_ENV'];
    const infoSpy = vi.spyOn(logger, 'info');

    try {
      process.env['NODE_ENV'] = 'production';
      const prodLogin = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'owner@skinaaclinic.com', password: 'TempOwner123!' });
      expect(prodLogin.status).toBe(200);
      const prodCookies = getSetCookies(prodLogin.headers);
      expect(prodCookies.find((c) => c.startsWith('accessToken='))).toContain('Secure');
      expect(prodCookies.find((c) => c.startsWith('refreshToken='))).toContain('Secure');

      const prodLogout = await request(app)
        .post('/api/v1/auth/logout')
        .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
        .set('Cookie', prodCookies);
      const prodCleared = getSetCookies(prodLogout.headers);
      expect(prodCleared.find((c) => c.startsWith('accessToken='))).toContain('Secure');
      expect(prodCleared.find((c) => c.startsWith('refreshToken='))).toContain('Secure');

      process.env['NODE_ENV'] = 'development';
      const forgotRes = await request(app)
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'owner@skinaaclinic.com' });
      expect(forgotRes.status).toBe(200);

      const devCall = infoSpy.mock.calls.find(
        (call) => call[1] === 'Development password reset link generated',
      );
      expect(devCall).toBeDefined();
      const resetLink = (devCall?.[0] as { resetLink: string }).resetLink;
      const rawToken = new URL(resetLink).searchParams.get('token')!;

      const resetRes = await request(app)
        .post('/api/v1/auth/reset-password')
        .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
        .send({ token: rawToken, newPassword: 'RecoveredPass123!' });
      expect(resetRes.status).toBe(200);

      // Login with new password succeeds
      process.env['NODE_ENV'] = 'test';
      const newLogin = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'owner@skinaaclinic.com', password: 'RecoveredPass123!' });
      expect(newLogin.status).toBe(200);
      expect(newLogin.body.data.user.mustChangePassword).toBe(false);

      // Token cannot be reused
      const tokenDoc = await PasswordResetTokenModel.findOne({
        tokenHash: hashToken(rawToken),
      }).lean();
      expect(tokenDoc?.usedAt).toBeInstanceOf(Date);
    }
    finally
    {
      process.env['NODE_ENV'] = originalNodeEnv;
    }
  });

  it('publishes all auth routes and cookieAuth in /api/v1/docs/openapi.json', async () => {
    const res = await request(app).get('/api/v1/docs/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.components?.securitySchemes).toHaveProperty('cookieAuth');
    expect(res.body.paths).toHaveProperty('/api/v1/auth/login');
    expect(res.body.paths).toHaveProperty('/api/v1/auth/refresh');
    expect(res.body.paths).toHaveProperty('/api/v1/auth/logout');
    expect(res.body.paths).toHaveProperty('/api/v1/auth/forgot-password');
    expect(res.body.paths).toHaveProperty('/api/v1/auth/reset-password');
    expect(res.body.paths).toHaveProperty('/api/v1/auth/change-password');
    expect(res.body.paths).toHaveProperty('/api/v1/auth/me');
  });

  it('enforces exact CLIENT_URL CORS origin with credentials on preflight', async () => {
    const allowedPreflight = await request(app)
      .options('/api/v1/auth/login')
      .set('Origin', env.CLIENT_URL)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'Content-Type, X-Requested-With');

    expect(allowedPreflight.status).toBe(204);
    expect(allowedPreflight.headers['access-control-allow-origin']).toBe(env.CLIENT_URL);
    expect(allowedPreflight.headers['access-control-allow-credentials']).toBe('true');

    const disallowedPreflight = await request(app)
      .options('/api/v1/auth/login')
      .set('Origin', 'https://evil.example.com')
      .set('Access-Control-Request-Method', 'POST');

    // Exact CLIENT_URL origin is never reflected from untrusted Origin headers
    expect(disallowedPreflight.headers['access-control-allow-origin']).toBe(env.CLIENT_URL);
    expect(disallowedPreflight.headers['access-control-allow-origin']).not.toBe(
      'https://evil.example.com',
    );
  });

  it('enforces loginRateLimiter only on failed logins (skipSuccessfulRequests) and returns 429', async () => {
    await createOwner();
    process.env['ENABLE_RATE_LIMIT_IN_TEST'] = 'true';
    try {
      // 22 successful logins from one clinic IP must NOT be blocked
      for (let i = 0; i < 22; i += 1) {
        const okRes = await request(app)
          .post('/api/v1/auth/login')
          .send({ email: 'owner@skinaaclinic.com', password: 'TempOwner123!' });
        expect(okRes.status).toBe(200);
      }

      // 20 failed attempts from the IP succeed with 401; 21st hits 429
      for (let i = 0; i < 20; i += 1) {
        const res = await request(app)
          .post('/api/v1/auth/login')
          .send({ email: 'missing@skinaaclinic.com', password: 'WrongPassword1!' });
        expect(res.status).toBe(401);
      }

      const limitedRes = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'missing@skinaaclinic.com', password: 'WrongPassword1!' });
      expect(limitedRes.status).toBe(429);
      expect(limitedRes.body).toEqual({
        success: false,
        message: 'Too many failed login attempts, please try again later.',
        code: 'TOO_MANY_REQUESTS',
      });
    }
    finally
    {
      delete process.env['ENABLE_RATE_LIMIT_IN_TEST'];
    }
  }, 15_000);
});
