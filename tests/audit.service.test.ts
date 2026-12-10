import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { AuditLogModel } from '../src/modules/audit/audit.model.js';
import * as AuditService from '../src/modules/audit/audit.service.js';

describe('AuditService', () => {
  let replSet: MongoMemoryReplSet;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replSet.getUri());
    await AuditLogModel.init();
  }, 120_000);

  afterEach(async () => {
    await AuditLogModel.deleteMany({});
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await replSet.stop();
  }, 30_000);

  describe('sanitizeMetadata', () => {
    it('strips keys containing password, token, hash, or secret (case-insensitive and nested)', () => {
      const original = {
        email: 'owner@skinaaclinic.com',
        password: 'plain-password',
        newPassword: 'new-password',
        refreshToken: 'rt-123',
        TOKEN_ID: 'tok-999',
        passwordHash: 'bcrypt-hash',
        clientSecret: 'sec-1',
        nested: {
          role: 'ADMIN',
          accessToken: 'at-123',
          deep: {
            SECRET_KEY: 'top-secret',
            reason: 'Role promoted',
          },
        },
        attempts: [
          { ip: '127.0.0.1', resetTokenHash: 'abc' },
          { ip: '127.0.0.2', outcome: 'blocked' },
        ],
      };

      const sanitized = AuditService.sanitizeMetadata(original);

      expect(sanitized).toEqual({
        email: 'owner@skinaaclinic.com',
        nested: {
          role: 'ADMIN',
          deep: {
            reason: 'Role promoted',
          },
        },
        attempts: [
          { ip: '127.0.0.1' },
          { ip: '127.0.0.2', outcome: 'blocked' },
        ],
      });
      // Original object must not be mutated
      expect(original.password).toBe('plain-password');
    });

    it('strips authorization and cookie keys and handles circular references safely', () => {
      const circular: Record<string, unknown> = {
        safeKey: 'ok',
        authorization: 'Bearer xyz',
        Cookie: 'session=123',
        headers: {
          Authorization: 'Bearer nested',
          cookie: 'rt=456',
          userAgent: 'vitest',
        },
      };
      circular['self'] = circular;

      const sanitized = AuditService.sanitizeMetadata(circular);

      expect(sanitized).toEqual({
        safeKey: 'ok',
        headers: {
          userAgent: 'vitest',
        },
        self: '[Circular]',
      });
    });
  });

  describe('record', () => {
    it('creates an append-only audit log with createdAt only and sanitized metadata', async () => {
      const actorId = new Types.ObjectId();
      const created = await AuditService.record({
        actorId,
        actorRole: 'OWNER',
        action: 'STAFF_CREATED',
        resource: 'staff',
        resourceId: '507f1f77bcf86cd799439011',
        status: 'SUCCESS',
        ip: '127.0.0.1',
        userAgent: 'vitest',
        metadata: {
          role: 'DOCTOR',
          temporaryPassword: 'TempPass123!',
          nested: {
            resetToken: 'tok-123',
            department: 'Dermatology',
          },
        },
      });

      expect(created.id).toBeDefined();
      expect(created.actorId).toBe(actorId.toString());
      expect(created.createdAt).toBeInstanceOf(Date);
      expect(created.metadata).toEqual({
        role: 'DOCTOR',
        nested: {
          department: 'Dermatology',
        },
      });

      const rawDoc = await AuditLogModel.findById(created.id).lean() as Record<string, unknown> | null;
      expect(rawDoc).not.toBeNull();
      expect(rawDoc?.['updatedAt']).toBeUndefined();
    });

    it('supports Mongoose transactions (commits and rolls back with session)', async () => {
      const actorId = new Types.ObjectId();

      // Aborted transaction must not persist audit log
      const abortSession = await mongoose.startSession();
      abortSession.startTransaction();
      await AuditService.record({
        actorId,
        actorRole: 'OWNER',
        action: 'STAFF_ROLE_CHANGED',
        resource: 'staff',
        resourceId: actorId.toString(),
        session: abortSession,
      });
      await abortSession.abortTransaction();
      await abortSession.endSession();

      expect(await AuditLogModel.countDocuments({})).toBe(0);

      // Committed transaction must persist audit log
      const commitSession = await mongoose.startSession();
      commitSession.startTransaction();
      await AuditService.record({
        actorId,
        actorRole: 'OWNER',
        action: 'STAFF_ROLE_CHANGED',
        resource: 'staff',
        resourceId: actorId.toString(),
        session: commitSession,
      });
      await commitSession.commitTransaction();
      await commitSession.endSession();

      expect(await AuditLogModel.countDocuments({})).toBe(1);
    });

    it('recordSafe logs errors without throwing when standalone audit write fails', async () => {
      const spy = vi.spyOn(AuditLogModel, 'create').mockRejectedValueOnce(new Error('DB write error'));

      await expect(
        AuditService.recordSafe({
          action: 'AUTH_LOGIN_FAILURE',
          resource: 'auth',
          status: 'FAILURE',
          metadata: { email: 'user@skinaaclinic.com' },
        }),
      ).resolves.toBeUndefined();

      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    });
  });

  describe('list', () => {
    it('filters by actorId, action, resource, status, IST date range, and paginates', async () => {
      const actor1 = new Types.ObjectId();
      const actor2 = new Types.ObjectId();

      await AuditLogModel.create([
        {
          actorId: actor1,
          actorRole: 'OWNER',
          action: 'STAFF_CREATED',
          resource: 'staff',
          resourceId: 'staff-1',
          status: 'SUCCESS',
          createdAt: new Date('2026-12-09T18:30:00.000Z'), // 2026-12-10 00:00:00 IST
        },
        {
          actorId: actor1,
          actorRole: 'OWNER',
          action: 'AUTH_LOGIN_FAILURE',
          resource: 'auth',
          status: 'FAILURE',
          createdAt: new Date('2026-12-10T06:00:00.000Z'), // 2026-12-10 11:30:00 IST
        },
        {
          actorId: actor2,
          actorRole: 'ADMIN',
          action: 'LEAVE_CREATED',
          resource: 'leaves',
          resourceId: 'leave-1',
          status: 'SUCCESS',
          createdAt: new Date('2026-12-11T06:00:00.000Z'), // 2026-12-11 11:30:00 IST
        },
      ]);

      const byActorAndDate = await AuditService.list({
        actorId: actor1.toString(),
        from: '2026-12-10',
        to: '2026-12-10',
      });
      expect(byActorAndDate.items).toHaveLength(2);
      expect(byActorAndDate.items[0]?.action).toBe('AUTH_LOGIN_FAILURE');
      expect(byActorAndDate.items[1]?.action).toBe('STAFF_CREATED');

      const byActionStatus = await AuditService.list({
        action: 'AUTH_LOGIN_FAILURE',
        resource: 'auth',
        status: 'FAILURE',
      });
      expect(byActionStatus.items).toHaveLength(1);
      expect(byActionStatus.items[0]?.resource).toBe('auth');

      const paginated = await AuditService.list({ page: 2, limit: 2 });
      expect(paginated.items).toHaveLength(1);
      expect(paginated.meta).toEqual({
        total: 3,
        page: 2,
        limit: 2,
        totalPages: 2,
      });
    });

    it('includes the full IST day for `to` filter and rejects invalid actorId', async () => {
      await AuditLogModel.create([
        {
          action: 'AUTH_LOGIN_SUCCESS',
          resource: 'auth',
          status: 'SUCCESS',
          createdAt: new Date('2026-12-10T18:29:59.999Z'), // 2026-12-10 23:59:59.999 IST
        },
        {
          action: 'AUTH_LOGOUT',
          resource: 'auth',
          status: 'SUCCESS',
          createdAt: new Date('2026-12-10T18:30:00.000Z'), // 2026-12-11 00:00:00.000 IST
        },
      ]);

      const endOfDay = await AuditService.list({ from: '2026-12-10', to: '2026-12-10' });
      expect(endOfDay.items).toHaveLength(1);
      expect(endOfDay.items[0]?.action).toBe('AUTH_LOGIN_SUCCESS');

      await expect(AuditService.list({ actorId: 'not-an-object-id' })).rejects.toMatchObject({
        status: 400,
        code: 'INVALID_ID',
      });
    });
  });
});
