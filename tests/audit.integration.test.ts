import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { app } from '../src/app.js';
import { AuditLogModel } from '../src/modules/audit/audit.model.js';
import { RefreshTokenModel } from '../src/modules/auth/auth.model.js';
import { StaffModel } from '../src/modules/staff/staff.model.js';
import * as StaffService from '../src/modules/staff/staff.service.js';
import type { StaffActor, StaffRole } from '../src/modules/staff/staff.types.js';
import { CSRF_HEADER_NAME, CSRF_HEADER_VALUE } from '../src/utils/csrf.js';

describe('Audit API Integration (/api/v1/audit)', () => {
  let replSet: MongoMemoryReplSet;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replSet.getUri());
    await Promise.all([
      StaffModel.init(),
      RefreshTokenModel.init(),
      AuditLogModel.init(),
    ]);
  }, 120_000);

  afterEach(async () => {
    await Promise.all([
      StaffModel.deleteMany({}),
      RefreshTokenModel.deleteMany({}),
      AuditLogModel.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await replSet.stop();
  }, 30_000);

  async function loginAs(email: string, tempPassword: string, finalPassword: string) {
    const agent = request.agent(app);
    const loginRes = await agent
      .post('/api/v1/auth/login')
      .send({ email, password: tempPassword });
    expect(loginRes.status).toBe(200);

    if (loginRes.body.data.user.mustChangePassword) {
      const changeRes = await agent
        .post('/api/v1/auth/change-password')
        .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
        .send({ currentPassword: tempPassword, newPassword: finalPassword });
      expect(changeRes.status).toBe(200);
    }

    return { agent, id: loginRes.body.data.user.id as string };
  }

  async function seedUsers() {
    const owner = await StaffService.create(
      {
        fullName: 'Dr. Owner',
        email: 'owner@skinaaclinic.com',
        phone: '9876543210',
        temporaryPassword: 'TempPass123!',
        role: 'OWNER',
      },
      null,
    );
    const ownerActor: StaffActor = { id: owner.id, role: 'OWNER' };

    const createUser = (role: StaffRole, email: string, phone: string) =>
      StaffService.create(
        {
          fullName: `${role} User`,
          email,
          phone,
          temporaryPassword: 'TempPass123!',
          role,
          ...(role === 'DOCTOR'
            ? { doctorProfile: { specialization: 'Dermatology', slotDurationMinutes: 15 } }
            : {}),
        },
        ownerActor,
      );

    const admin = await createUser('ADMIN', 'admin@skinaaclinic.com', '9876543211');
    const doctor = await createUser('DOCTOR', 'doctor@skinaaclinic.com', '9876543212');
    const rec = await createUser('RECEPTIONIST', 'rec@skinaaclinic.com', '9876543213');
    const tele = await createUser('TELECALLER', 'tele@skinaaclinic.com', '9876543214');
    const acc = await createUser('ACCOUNTANT', 'acc@skinaaclinic.com', '9876543215');

    return { owner, admin, doctor, rec, tele, acc };
  }

  it('rejects unauthenticated requests with 401 and non-OWNER/non-ADMIN roles with 403', async () => {
    await seedUsers();

    expect((await request(app).get('/api/v1/audit')).status).toBe(401);

    for (const email of [
      'doctor@skinaaclinic.com',
      'rec@skinaaclinic.com',
      'tele@skinaaclinic.com',
      'acc@skinaaclinic.com',
    ]) {
      const { agent } = await loginAs(email, 'TempPass123!', 'FinalPass123!');
      const res = await agent.get('/api/v1/audit');
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    }
  });

  it('allows OWNER and ADMIN to query audit logs with filters and validates query params (422)', async () => {
    const { owner } = await seedUsers();

    const { agent: ownerAgent } = await loginAs(
      'owner@skinaaclinic.com',
      'TempPass123!',
      'OwnerFinal123!',
    );
    const { agent: adminAgent } = await loginAs(
      'admin@skinaaclinic.com',
      'TempPass123!',
      'AdminFinal123!',
    );

    const allRes = await ownerAgent.get('/api/v1/audit?limit=50');
    expect(allRes.status).toBe(200);
    expect(allRes.body.data.items.length).toBeGreaterThan(0);
    expect(allRes.body.data.meta).toHaveProperty('total');

    const adminFiltered = await adminAgent.get(
      `/api/v1/audit?actorId=${owner.id}&action=STAFF_CREATED&resource=staff&status=SUCCESS&page=1&limit=5`,
    );
    expect(adminFiltered.status).toBe(200);
    expect(adminFiltered.body.data.items).toHaveLength(5);
    expect(adminFiltered.body.data.items.every((i: { action: string }) => i.action === 'STAFF_CREATED')).toBe(true);

    // 422 validation errors
    expect((await ownerAgent.get('/api/v1/audit?actorId=bad-id')).status).toBe(422);
    expect((await ownerAgent.get('/api/v1/audit?from=2026-12-10&to=2026-12-09')).status).toBe(422);
    expect((await ownerAgent.get('/api/v1/audit?limit=101')).status).toBe(422);
  });

  it('publishes GET /api/v1/audit in OpenAPI specification', async () => {
    const res = await request(app).get('/api/v1/docs/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.paths).toHaveProperty('/api/v1/audit');
    expect(res.body.paths['/api/v1/audit']).toHaveProperty('get');
    expect(res.body.paths['/api/v1/audit']).not.toHaveProperty('post');
  });
});
