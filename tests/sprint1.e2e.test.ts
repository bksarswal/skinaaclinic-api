import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { app } from '../src/app.js';
import { AuditLogModel } from '../src/modules/audit/audit.model.js';
import { RefreshTokenModel } from '../src/modules/auth/auth.model.js';
import { StaffLeaveModel } from '../src/modules/staff/leave.model.js';
import { StaffModel } from '../src/modules/staff/staff.model.js';
import { runSeedOwner } from '../src/scripts/seed-owner.js';
import { CSRF_HEADER_NAME, CSRF_HEADER_VALUE } from '../src/utils/csrf.js';
import { logger } from '../src/utils/logger.js';

function getCookieValue(headers: Record<string, unknown>, name: string): string {
  const raw = headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  const match = list.find((item) => typeof item === 'string' && item.startsWith(`${name}=`));
  if (!match) {
    throw new Error(`Cookie ${name} not found`);
  }
  return match.split(';')[0]!.slice(name.length + 1);
}

describe('Sprint 1 End-to-End Demo Scenario', () => {
  let replSet: MongoMemoryReplSet;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replSet.getUri());
    await Promise.all([
      StaffModel.init(),
      StaffLeaveModel.init(),
      RefreshTokenModel.init(),
      AuditLogModel.init(),
    ]);
  }, 120_000);

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all([
      StaffModel.deleteMany({}),
      StaffLeaveModel.deleteMany({}),
      RefreshTokenModel.deleteMany({}),
      AuditLogModel.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await replSet.stop();
  }, 30_000);

  it('executes the full Sprint 1 deliverable from owner seed through RBAC, refresh, logout, and audit verification', async () => {
    const seedPassword = 'SeedOwnerTemp123!';
    const infoSpy = vi.spyOn(logger, 'info');

    // 1. Seed initial OWNER (idempotent, mustChangePassword=true, OWNER_SEEDED audit, never logs password)
    const seedEnv = {
      SEED_OWNER_NAME: 'Dr. Aarav Sharma',
      SEED_OWNER_EMAIL: 'owner@skinaaclinic.com',
      SEED_OWNER_PHONE: '9876543210',
      SEED_OWNER_PASSWORD: seedPassword,
    };
    const firstSeed = await runSeedOwner(seedEnv);
    expect(firstSeed.seeded).toBe(true);

    const secondSeed = await runSeedOwner(seedEnv);
    expect(secondSeed.seeded).toBe(false);
    expect(secondSeed.ownerId).toBe(firstSeed.ownerId);

    expect(JSON.stringify(infoSpy.mock.calls)).not.toContain(seedPassword);

    // 2. Owner first login with forced password change
    const ownerAgent = request.agent(app);
    const ownerLogin = await ownerAgent
      .post('/api/v1/auth/login')
      .send({ email: 'owner@skinaaclinic.com', password: seedPassword });
    expect(ownerLogin.status).toBe(200);
    expect(ownerLogin.body.data.user.mustChangePassword).toBe(true);

    // Blocked from /staff until password is changed
    const blockedBeforeChange = await ownerAgent.get('/api/v1/staff');
    expect(blockedBeforeChange.status).toBe(403);
    expect(blockedBeforeChange.body.code).toBe('PASSWORD_CHANGE_REQUIRED');

    const ownerChangePwd = await ownerAgent
      .post('/api/v1/auth/change-password')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({ currentPassword: seedPassword, newPassword: 'OwnerRealPass123!' });
    expect(ownerChangePwd.status).toBe(200);
    expect(ownerChangePwd.body.data.user.mustChangePassword).toBe(false);

    // 3. Owner creates a DOCTOR and a RECEPTIONIST
    const createDoctor = await ownerAgent
      .post('/api/v1/staff')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({
        fullName: 'Dr. Kavya Nair',
        email: 'kavya@skinaaclinic.com',
        phone: '9876500001',
        temporaryPassword: 'DocTempPass123!',
        role: 'DOCTOR',
        doctorProfile: {
          specialization: 'Dermatology',
          slotDurationMinutes: 15,
          consultationFeePaise: 70000,
        },
      });
    expect(createDoctor.status).toBe(201);
    const doctorId = createDoctor.body.data.staff.id as string;

    const createReceptionist = await ownerAgent
      .post('/api/v1/staff')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({
        fullName: 'Riya Verma',
        email: 'riya@skinaaclinic.com',
        phone: '9876500002',
        temporaryPassword: 'RecTempPass123!',
        role: 'RECEPTIONIST',
      });
    expect(createReceptionist.status).toBe(201);

    // 4. Owner adds shifts and a leave for the doctor
    const addShifts = await ownerAgent
      .put(`/api/v1/staff/${doctorId}/shifts`)
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({
        shifts: [
          { dayOfWeek: 1, startTime: '09:30', endTime: '13:30' },
          { dayOfWeek: 1, startTime: '16:30', endTime: '20:00' },
        ],
      });
    expect(addShifts.status).toBe(200);
    expect(addShifts.body.data.staff.shifts).toHaveLength(2);

    const addLeave = await ownerAgent
      .post(`/api/v1/staff/${doctorId}/leaves`)
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({
        startDate: '2026-12-28',
        endDate: '2026-12-28',
        startTime: '09:30',
        endTime: '13:30',
        reason: 'Conference',
      });
    expect(addLeave.status).toBe(201);
    expect(addLeave.body.data.leave.status).toBe('APPROVED');

    // 5. Receptionist logs in, changes password, sees only limited doctors list, and gets 403 on POST /staff and GET /audit
    const recAgent = request.agent(app);
    const recLogin = await recAgent
      .post('/api/v1/auth/login')
      .send({ email: 'riya@skinaaclinic.com', password: 'RecTempPass123!' });
    expect(recLogin.status).toBe(200);

    const recChangePwd = await recAgent
      .post('/api/v1/auth/change-password')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({ currentPassword: 'RecTempPass123!', newPassword: 'RecRealPass123!' });
    expect(recChangePwd.status).toBe(200);
    const recRefreshAfterChange = getCookieValue(recChangePwd.headers, 'refreshToken');

    const recStaffList = await recAgent.get('/api/v1/staff');
    expect(recStaffList.status).toBe(200);
    expect(recStaffList.body.data.items).toHaveLength(1);
    expect(recStaffList.body.data.items[0]).toEqual({
      id: doctorId,
      fullName: 'Dr. Kavya Nair',
      specialization: 'Dermatology',
      shifts: [
        { dayOfWeek: 1, startTime: '09:30', endTime: '13:30' },
        { dayOfWeek: 1, startTime: '16:30', endTime: '20:00' },
      ],
    });

    const recCreateStaff = await recAgent
      .post('/api/v1/staff')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({
        fullName: 'Unauthorized',
        email: 'unauth@skinaaclinic.com',
        phone: '9876500003',
        temporaryPassword: 'TempPass123!',
        role: 'TELECALLER',
      });
    expect(recCreateStaff.status).toBe(403);

    const recAudit = await recAgent.get('/api/v1/audit');
    expect(recAudit.status).toBe(403);

    // 6. Receptionist refreshes, then logs out, then old refresh token is rejected
    const recRefresh = await recAgent
      .post('/api/v1/auth/refresh')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE);
    expect(recRefresh.status).toBe(200);
    const recRotatedRefresh = getCookieValue(recRefresh.headers, 'refreshToken');

    const recLogout = await recAgent
      .post('/api/v1/auth/logout')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE);
    expect(recLogout.status).toBe(200);

    const oldRefreshRejected = await request(app)
      .post('/api/v1/auth/refresh')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .set('Cookie', [`refreshToken=${recRefreshAfterChange}`]);
    expect(oldRefreshRejected.status).toBe(401);

    const loggedOutRefreshRejected = await request(app)
      .post('/api/v1/auth/refresh')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .set('Cookie', [`refreshToken=${recRotatedRefresh}`]);
    expect(loggedOutRefreshRejected.status).toBe(401);

    // 7. Owner reads the audit log and verifies all expected Sprint 1 actions
    const auditRes = await ownerAgent.get('/api/v1/audit?limit=100');
    expect(auditRes.status).toBe(200);

    const actions = new Set(
      (auditRes.body.data.items as Array<{ action: string }>).map((entry) => entry.action),
    );
    expect(actions.has('OWNER_SEEDED')).toBe(true);
    expect(actions.has('AUTH_LOGIN_SUCCESS')).toBe(true);
    expect(actions.has('STAFF_CREATED')).toBe(true);
    expect(actions.has('LEAVE_CREATED')).toBe(true);
    expect(actions.has('AUTH_LOGOUT')).toBe(true);
  });
});
