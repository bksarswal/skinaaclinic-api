import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { app } from '../src/app.js';
import { AuditLogModel } from '../src/modules/audit/audit.model.js';
import { RefreshTokenModel } from '../src/modules/auth/auth.model.js';
import { StaffLeaveModel } from '../src/modules/staff/leave.model.js';
import { StaffModel } from '../src/modules/staff/staff.model.js';
import * as StaffService from '../src/modules/staff/staff.service.js';
import type { StaffActor, StaffRole } from '../src/modules/staff/staff.types.js';
import { CSRF_HEADER_NAME, CSRF_HEADER_VALUE } from '../src/utils/csrf.js';

describe('Staff API Integration (/api/v1/staff)', () => {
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

    return { agent, userId: loginRes.body.data.user.id as string };
  }

  async function seedAllRoles() {
    const owner = await StaffService.create(
      {
        fullName: 'Dr. Owner',
        email: 'owner@skinaaclinic.com',
        phone: '9876543210',
        temporaryPassword: 'TempPass123!',
        role: 'OWNER',
        doctorProfile: { specialization: 'Dermatology', slotDurationMinutes: 15 },
      },
      null,
    );
    const ownerActor: StaffActor = { id: owner.id, role: 'OWNER' };

    const createRoleUser = async (
      role: StaffRole,
      name: string,
      email: string,
      phone: string,
    ) => {
      return StaffService.create(
        {
          fullName: name,
          email,
          phone,
          temporaryPassword: 'TempPass123!',
          role,
          ...(role === 'DOCTOR'
            ? { doctorProfile: { specialization: 'Cosmetology', slotDurationMinutes: 20 } }
            : {}),
        },
        ownerActor,
      );
    };

    const admin = await createRoleUser('ADMIN', 'Admin User', 'admin@skinaaclinic.com', '9876543211');
    const doctor = await createRoleUser('DOCTOR', 'Dr. Doctor', 'doctor@skinaaclinic.com', '9876543212');
    const receptionist = await createRoleUser('RECEPTIONIST', 'Rec User', 'rec@skinaaclinic.com', '9876543213');
    const telecaller = await createRoleUser('TELECALLER', 'Tele User', 'tele@skinaaclinic.com', '9876543214');
    const accountant = await createRoleUser('ACCOUNTANT', 'Acc User', 'acc@skinaaclinic.com', '9876543215');

    return { owner, admin, doctor, receptionist, telecaller, accountant };
  }

  it('rejects unauthenticated calls with 401 across all staff and leave endpoints', async () => {
    const fakeId = '507f1f77bcf86cd799439011';

    expect((await request(app).get('/api/v1/staff')).status).toBe(401);
    expect((await request(app).get(`/api/v1/staff/${fakeId}`)).status).toBe(401);
    expect(
      (await request(app).post('/api/v1/staff').set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE).send({})).status,
    ).toBe(401);
    expect(
      (await request(app).patch(`/api/v1/staff/${fakeId}`).set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE).send({})).status,
    ).toBe(401);
    expect(
      (await request(app).delete(`/api/v1/staff/${fakeId}`).set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)).status,
    ).toBe(401);
    expect(
      (await request(app).put(`/api/v1/staff/${fakeId}/shifts`).set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE).send({})).status,
    ).toBe(401);
    expect(
      (await request(app).post(`/api/v1/staff/${fakeId}/reset-password`).set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE).send({})).status,
    ).toBe(401);
    expect(
      (await request(app).post(`/api/v1/staff/${fakeId}/leaves`).set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE).send({})).status,
    ).toBe(401);
    expect((await request(app).get(`/api/v1/staff/${fakeId}/leaves`)).status).toBe(401);
    expect(
      (await request(app).patch(`/api/v1/staff/${fakeId}/leaves/${fakeId}/cancel`).set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)).status,
    ).toBe(401);
  });

  it('supports POST, GET, GET/:id, PATCH, PUT shifts, POST reset-password, and DELETE with 422 and 409 checks', async () => {
    await seedAllRoles();
    const { agent: ownerAgent } = await loginAs(
      'owner@skinaaclinic.com',
      'TempPass123!',
      'OwnerFinal123!',
    );

    // 422 validation errors
    const invalidCreate = await ownerAgent
      .post('/api/v1/staff')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({
        fullName: 'Bad Doc',
        email: 'not-an-email',
        phone: '12345',
        temporaryPassword: 'short',
        role: 'DOCTOR',
      });
    expect(invalidCreate.status).toBe(422);
    expect(invalidCreate.body.code).toBe('VALIDATION_ERROR');

    // 201 create doctor & ensure temporary password is never echoed in response or audit logs
    const tempPass = 'TempDoc123!';
    const createRes = await ownerAgent
      .post('/api/v1/staff')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({
        fullName: 'Dr. Nisha',
        email: 'nisha@skinaaclinic.com',
        phone: '9876500100',
        temporaryPassword: tempPass,
        role: 'DOCTOR',
        doctorProfile: {
          specialization: 'Trichology',
          slotDurationMinutes: 15,
          consultationFeePaise: 60000,
        },
      });
    expect(createRes.status).toBe(201);
    const nishaId = createRes.body.data.staff.id as string;
    expect(createRes.body.data.staff.phone).toBe('+919876500100');
    expect(createRes.body.data.staff.mustChangePassword).toBe(true);
    expect(JSON.stringify(createRes.body)).not.toContain(tempPass);
    expect(createRes.body.data.staff).not.toHaveProperty('temporaryPassword');
    expect(createRes.body.data.staff).not.toHaveProperty('passwordHash');

    const createAudits = await AuditLogModel.find({
      action: 'STAFF_CREATED',
      resourceId: nishaId,
    }).lean();
    expect(createAudits).toHaveLength(1);
    expect(JSON.stringify(createAudits)).not.toContain(tempPass);

    // 422 strict body rejects unknown and internal fields on PATCH and POST
    for (const forbiddenField of [
      { passwordHash: 'hack' },
      { sessionsValidAfter: new Date().toISOString() },
      { failedLoginAttempts: 0 },
      { lockUntil: null },
      { deletedAt: null },
      { createdBy: nishaId },
      { concurrencyVersion: 99 },
      { unknownField: 'abc' },
    ]) {
      const strictPatchRes = await ownerAgent
        .patch(`/api/v1/staff/${nishaId}`)
        .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
        .send(forbiddenField);
      expect(strictPatchRes.status).toBe(422);
      expect(strictPatchRes.body.code).toBe('VALIDATION_ERROR');
    }

    // 422 pagination limit > 100 or <= 0
    expect((await ownerAgent.get('/api/v1/staff?limit=101')).status).toBe(422);
    expect((await ownerAgent.get('/api/v1/staff?limit=0')).status).toBe(422);
    expect((await ownerAgent.get('/api/v1/staff?page=0')).status).toBe(422);
    expect((await ownerAgent.get(`/api/v1/staff/${nishaId}/leaves?limit=101`)).status).toBe(422);

    // 409 duplicate email
    const dupEmailRes = await ownerAgent
      .post('/api/v1/staff')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({
        fullName: 'Dup Email',
        email: 'nisha@skinaaclinic.com',
        phone: '9876500101',
        temporaryPassword: 'TempDoc123!',
        role: 'TELECALLER',
      });
    expect(dupEmailRes.status).toBe(409);
    expect(dupEmailRes.body.code).toBe('DUPLICATE_EMAIL');

    // 409 duplicate phone
    const dupPhoneRes = await ownerAgent
      .post('/api/v1/staff')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({
        fullName: 'Dup Phone',
        email: 'other@skinaaclinic.com',
        phone: '09876500100',
        temporaryPassword: 'TempDoc123!',
        role: 'TELECALLER',
      });
    expect(dupPhoneRes.status).toBe(409);
    expect(dupPhoneRes.body.code).toBe('DUPLICATE_PHONE');

    // GET /:id
    const getRes = await ownerAgent.get(`/api/v1/staff/${nishaId}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.staff.email).toBe('nisha@skinaaclinic.com');

    // Invalid ID -> 422
    const badIdRes = await ownerAgent.get('/api/v1/staff/not-valid-id');
    expect(badIdRes.status).toBe(422);

    // PATCH /:id
    const patchRes = await ownerAgent
      .patch(`/api/v1/staff/${nishaId}`)
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({ fullName: 'Dr. Nisha Sharma' });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.staff.fullName).toBe('Dr. Nisha Sharma');

    // PUT /:id/shifts (422 on overlap, 200 on valid split shifts)
    const badShifts = await ownerAgent
      .put(`/api/v1/staff/${nishaId}/shifts`)
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({
        shifts: [
          { dayOfWeek: 1, startTime: '09:00', endTime: '13:00' },
          { dayOfWeek: 1, startTime: '12:00', endTime: '16:00' },
        ],
      });
    expect(badShifts.status).toBe(422);

    const goodShifts = await ownerAgent
      .put(`/api/v1/staff/${nishaId}/shifts`)
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({
        shifts: [
          { dayOfWeek: 1, startTime: '09:00', endTime: '13:00' },
          { dayOfWeek: 1, startTime: '16:00', endTime: '20:00' },
        ],
      });
    expect(goodShifts.status).toBe(200);
    expect(goodShifts.body.data.staff.shifts).toHaveLength(2);

    // POST /:id/reset-password must never echo password in response or audit logs
    const resetTemp = 'ResetTemp123!';
    const resetPwdRes = await ownerAgent
      .post(`/api/v1/staff/${nishaId}/reset-password`)
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({ newTemporaryPassword: resetTemp });
    expect(resetPwdRes.status).toBe(200);
    expect(resetPwdRes.body.data.staff.mustChangePassword).toBe(true);
    expect(JSON.stringify(resetPwdRes.body)).not.toContain(resetTemp);
    expect(resetPwdRes.body.data.staff).not.toHaveProperty('passwordHash');

    const resetAudits = await AuditLogModel.find({
      action: 'STAFF_PASSWORD_RESET',
      resourceId: nishaId,
    }).lean();
    expect(resetAudits).toHaveLength(1);
    expect(JSON.stringify(resetAudits)).not.toContain(resetTemp);

    // DELETE /:id
    const deleteRes = await ownerAgent
      .delete(`/api/v1/staff/${nishaId}`)
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE);
    expect(deleteRes.status).toBe(200);

    // Confirm deleted user is gone from GET /:id
    const getDeleted = await ownerAgent.get(`/api/v1/staff/${nishaId}`);
    expect(getDeleted.status).toBe(404);
  });

  it('enforces RBAC per role, field visibility, and ADMIN role hierarchy over HTTP', async () => {
    const { owner, admin, doctor, receptionist } = await seedAllRoles();

    const { agent: adminAgent } = await loginAs('admin@skinaaclinic.com', 'TempPass123!', 'AdminFinal123!');
    const { agent: docAgent } = await loginAs('doctor@skinaaclinic.com', 'TempPass123!', 'DocFinal123!');
    const { agent: recAgent } = await loginAs('rec@skinaaclinic.com', 'TempPass123!', 'RecFinal123!');
    const { agent: teleAgent } = await loginAs('tele@skinaaclinic.com', 'TempPass123!', 'TeleFinal123!');
    const { agent: accAgent } = await loginAs('acc@skinaaclinic.com', 'TempPass123!', 'AccFinal123!');

    // ADMIN gets full staff fields, but cannot create/update/reset-password/delete OWNER or ADMIN
    const adminList = await adminAgent.get('/api/v1/staff');
    expect(adminList.status).toBe(200);
    expect(adminList.body.data.items).toHaveLength(6);
    expect(adminList.body.data.items[0]).toHaveProperty('email');

    const adminCreateAdmin = await adminAgent
      .post('/api/v1/staff')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({
        fullName: 'Rogue Admin',
        email: 'rogue@skinaaclinic.com',
        phone: '9876500200',
        temporaryPassword: 'TempPass123!',
        role: 'ADMIN',
      });
    expect(adminCreateAdmin.status).toBe(403);

    const adminResetOwner = await adminAgent
      .post(`/api/v1/staff/${owner.id}/reset-password`)
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({ newTemporaryPassword: 'NewPass123!' });
    expect(adminResetOwner.status).toBe(403);

    const secondAdmin = await StaffService.create(
      {
        fullName: 'Second Admin',
        email: 'admin2@skinaaclinic.com',
        phone: '9876543299',
        temporaryPassword: 'TempPass123!',
        role: 'ADMIN',
      },
      { id: owner.id, role: 'OWNER' },
    );

    const adminResetOtherAdmin = await adminAgent
      .post(`/api/v1/staff/${secondAdmin.id}/reset-password`)
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({ newTemporaryPassword: 'NewPass123!' });
    expect(adminResetOtherAdmin.status).toBe(403);

    const adminUpdateOwner = await adminAgent
      .patch(`/api/v1/staff/${owner.id}`)
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({ fullName: 'Changed' });
    expect(adminUpdateOwner.status).toBe(403);

    // RECEPTIONIST, TELECALLER, DOCTOR get limited doctors-only projection and 403 on mutations
    for (const agent of [recAgent, teleAgent, docAgent]) {
      const listRes = await agent.get('/api/v1/staff');
      expect(listRes.status).toBe(200);
      // Only owner (has doctorProfile) + doctor
      expect(listRes.body.data.items).toHaveLength(2);
      for (const item of listRes.body.data.items as Array<Record<string, unknown>>) {
        expect(Object.keys(item).sort()).toEqual(['fullName', 'id', 'shifts', 'specialization']);
        expect(item).not.toHaveProperty('email');
        expect(item).not.toHaveProperty('phone');
      }

      // Cannot view non-doctor staff by ID
      const getRec = await agent.get(`/api/v1/staff/${receptionist.id}`);
      expect(getRec.status).toBe(404);

      // Cannot mutate staff
      const createAttempt = await agent
        .post('/api/v1/staff')
        .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
        .send({
          fullName: 'X',
          email: 'x@skinaaclinic.com',
          phone: '9876500201',
          temporaryPassword: 'TempPass123!',
          role: 'TELECALLER',
        });
      expect(createAttempt.status).toBe(403);

      const shiftsAttempt = await agent
        .put(`/api/v1/staff/${doctor.id}/shifts`)
        .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
        .send({ shifts: [] });
      expect(shiftsAttempt.status).toBe(403);
    }

    // ACCOUNTANT gets 403 on everything in staff/leaves
    expect((await accAgent.get('/api/v1/staff')).status).toBe(403);
    expect((await accAgent.get(`/api/v1/staff/${doctor.id}`)).status).toBe(403);
    expect((await accAgent.get(`/api/v1/staff/${doctor.id}/leaves`)).status).toBe(403);
    expect((await recAgent.get(`/api/v1/staff/${doctor.id}/leaves`)).status).toBe(403);
    expect((await adminAgent.get(`/api/v1/staff/${admin.id}`)).status).toBe(200);

    // ADMIN can reset password for DOCTOR (non-OWNER/non-ADMIN)
    const adminResetDoctor = await adminAgent
      .post(`/api/v1/staff/${doctor.id}/reset-password`)
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({ newTemporaryPassword: 'DocReset123!' });
    expect(adminResetDoctor.status).toBe(200);
  });

  it('manages leaves over HTTP: create (201), overlap (409), validation (422), DOCTOR own-only (200/403), cancel (200)', async () => {
    const { owner, doctor } = await seedAllRoles();

    const { agent: ownerAgent } = await loginAs('owner@skinaaclinic.com', 'TempPass123!', 'OwnerFinal123!');
    const { agent: docAgent } = await loginAs('doctor@skinaaclinic.com', 'TempPass123!', 'DocFinal123!');

    // 422 invalid leave date
    const badLeave = await ownerAgent
      .post(`/api/v1/staff/${doctor.id}/leaves`)
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({ startDate: '2026-02-30', endDate: '2026-02-30' });
    expect(badLeave.status).toBe(422);

    // 201 create leave
    const createdLeave = await ownerAgent
      .post(`/api/v1/staff/${doctor.id}/leaves`)
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({
        startDate: '2026-12-25',
        endDate: '2026-12-25',
        startTime: '09:00',
        endTime: '13:00',
        reason: 'Morning off',
      });
    expect(createdLeave.status).toBe(201);
    expect(createdLeave.body.data.leave.status).toBe('APPROVED');
    const leaveId = createdLeave.body.data.leave.id as string;

    // 409 overlapping leave
    const overlapLeave = await ownerAgent
      .post(`/api/v1/staff/${doctor.id}/leaves`)
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({ startDate: '2026-12-25', endDate: '2026-12-26' });
    expect(overlapLeave.status).toBe(409);
    expect(overlapLeave.body.code).toBe('LEAVE_OVERLAP');

    // DOCTOR cannot create or cancel leaves (403)
    const docCreateAttempt = await docAgent
      .post(`/api/v1/staff/${doctor.id}/leaves`)
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
      .send({ startDate: '2026-12-28', endDate: '2026-12-28' });
    expect(docCreateAttempt.status).toBe(403);

    const docCancelAttempt = await docAgent
      .patch(`/api/v1/staff/${doctor.id}/leaves/${leaveId}/cancel`)
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE);
    expect(docCancelAttempt.status).toBe(403);

    // DOCTOR can list own leaves (200) but not another doctor's leaves (403)
    const secondDoctor = await StaffService.create(
      {
        fullName: 'Dr. Second',
        email: 'doctor2@skinaaclinic.com',
        phone: '9876543288',
        temporaryPassword: 'TempPass123!',
        role: 'DOCTOR',
        doctorProfile: { specialization: 'Hair', slotDurationMinutes: 15 },
      },
      { id: owner.id, role: 'OWNER' },
    );

    const docOwnLeaves = await docAgent.get(`/api/v1/staff/${doctor.id}/leaves`);
    expect(docOwnLeaves.status).toBe(200);
    expect(docOwnLeaves.body.data.items).toHaveLength(1);

    const docOtherDoctorLeaves = await docAgent.get(`/api/v1/staff/${secondDoctor.id}/leaves`);
    expect(docOtherDoctorLeaves.status).toBe(403);

    const docOtherLeaves = await docAgent.get(`/api/v1/staff/${owner.id}/leaves`);
    expect(docOtherLeaves.status).toBe(403);

    // OWNER cancels leave (200)
    const cancelRes = await ownerAgent
      .patch(`/api/v1/staff/${doctor.id}/leaves/${leaveId}/cancel`)
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.leave.status).toBe('CANCELLED');
  });

  it('handles concurrent staff creation with identical email returning one 201 and one 409', async () => {
    await seedAllRoles();
    const { agent: ownerAgent } = await loginAs(
      'owner@skinaaclinic.com',
      'TempPass123!',
      'OwnerFinal123!',
    );

    const payload = {
      fullName: 'Concurrent Staff',
      email: 'concurrent@skinaaclinic.com',
      phone: '9876500999',
      temporaryPassword: 'TempPass123!',
      role: 'TELECALLER' as const,
    };

    const [res1, res2] = await Promise.all([
      ownerAgent
        .post('/api/v1/staff')
        .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
        .send(payload),
      ownerAgent
        .post('/api/v1/staff')
        .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE)
        .send({ ...payload, phone: '9876500998' }),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);
  });

  it('publishes all /api/v1/staff routes in OpenAPI specification', async () => {
    const res = await request(app).get('/api/v1/docs/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.paths).toHaveProperty('/api/v1/staff');
    expect(res.body.paths).toHaveProperty('/api/v1/staff/{id}');
    expect(res.body.paths).toHaveProperty('/api/v1/staff/{id}/shifts');
    expect(res.body.paths).toHaveProperty('/api/v1/staff/{id}/reset-password');
    expect(res.body.paths).toHaveProperty('/api/v1/staff/{id}/leaves');
    expect(res.body.paths).toHaveProperty('/api/v1/staff/{id}/leaves/{leaveId}/cancel');
  });
});
