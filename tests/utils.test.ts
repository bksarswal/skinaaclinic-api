import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { generateOpaqueToken, hashToken } from '../src/utils/crypto.js';
import {
  paginationQuerySchema,
  getPagination,
  buildPaginationMeta,
} from '../src/utils/pagination.js';
import { createRateLimiter } from '../src/utils/rateLimit.js';

describe('Crypto, Pagination & RateLimit Utilities', () => {
  it('generates opaque hex tokens and deterministic SHA-256 hashes', () => {
    const token1 = generateOpaqueToken();
    const token2 = generateOpaqueToken();
    expect(token1).toHaveLength(64);
    expect(token1).not.toBe(token2);
    expect(hashToken(token1)).toHaveLength(64);
    expect(hashToken(token1)).toBe(hashToken(token1));
  });

  it('parses pagination query and builds pagination metadata', () => {
    const query = paginationQuerySchema.parse({ page: '2', limit: '15' });
    expect(getPagination(query)).toEqual({ page: 2, limit: 15, skip: 15 });
    expect(buildPaginationMeta(35, 2, 15)).toEqual({
      total: 35,
      page: 2,
      limit: 15,
      totalPages: 3,
    });
    expect(buildPaginationMeta(0, 1, 20)).toEqual({
      total: 0,
      page: 1,
      limit: 20,
      totalPages: 0,
    });
  });

  it('createRateLimiter enforces limit with TOO_MANY_REQUESTS error shape when enabled', async () => {
    const testApp = express();
    testApp.use(
      createRateLimiter({
        windowMs: 60_000,
        limit: 1,
        skipInTest: false,
      }),
    );
    testApp.get('/ping', (_req, res) => {
      res.status(200).json({ ok: true });
    });

    const first = await request(testApp).get('/ping');
    expect(first.status).toBe(200);

    const second = await request(testApp).get('/ping');
    expect(second.status).toBe(429);
    expect(second.body).toEqual({
      success: false,
      message: 'Too many requests, please try again later.',
      code: 'TOO_MANY_REQUESTS',
    });
  });
});
