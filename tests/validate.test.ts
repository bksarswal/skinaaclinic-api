import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { z } from 'zod';
import {
  validate,
  getValidated,
  objectIdSchema,
  idParamsSchema,
} from '../src/utils/validate.js';
import { sendSuccess } from '../src/utils/response.js';
import { openApiRegistry } from '../src/config/openapi.js';
import { indianPhoneSchema } from '../src/utils/phone.js';

describe('validate middleware', () => {
  it('validates body, query, and params without mutating Express 5 req.query', async () => {
    const testApp = express();
    testApp.use(express.json());

    const bodySchema = z.object({ name: z.string().trim().min(1) });
    const querySchema = z.object({ page: z.coerce.number().int().min(1).default(1) });

    testApp.post(
      '/items/:id',
      validate({ body: bodySchema, query: querySchema, params: idParamsSchema }),
      (req, res) => {
        const validated = getValidated<{ name: string }, { page: number }, { id: string }>(res);
        return sendSuccess(res, {
          statusCode: 200,
          message: 'OK',
          data: {
            validated,
            body: req.body,
          },
        });
      },
    );

    const id = '507f1f77bcf86cd799439011';
    const res = await request(testApp)
      .post(`/items/${id}?page=3`)
      .send({ name: '  Dr. Aarti  ', extra: 'ignored' });

    expect(res.status).toBe(200);
    expect(res.body.data.validated).toEqual({
      body: { name: 'Dr. Aarti' },
      query: { page: 3 },
      params: { id },
    });
    expect(res.body.data.body).toEqual({ name: 'Dr. Aarti' });
  });

  it('returns 400 VALIDATION_ERROR with field issues when validation fails', async () => {
    const testApp = express();
    testApp.use(express.json());

    const bodySchema = z.object({ email: z.string().email() });
    const querySchema = z.object({ limit: z.coerce.number().int().min(1) });

    testApp.post(
      '/items/:id',
      validate({ body: bodySchema, query: querySchema, params: idParamsSchema }),
      (_req, res) => sendSuccess(res, { statusCode: 200, message: 'OK' }),
    );

    const res = await request(testApp)
      .post('/items/not-an-id?limit=0')
      .send({ email: 'bad-email' });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(res.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'id' }),
        expect.objectContaining({ field: 'limit' }),
        expect.objectContaining({ field: 'email' }),
      ]),
    );
  });

  it('validates 24-hex ObjectId strings', () => {
    expect(objectIdSchema.safeParse('507f1f77bcf86cd799439011').success).toBe(true);
    expect(objectIdSchema.safeParse('invalid').success).toBe(false);
  });

  it('registers schemas using indianPhoneSchema in OpenAPI without error', () => {
    const schema = z.object({ phone: indianPhoneSchema });
    expect(() =>
      openApiRegistry.register('TestPhoneInput', schema),
    ).not.toThrow();
  });
});
