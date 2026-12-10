import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  CSRF_HEADER_NAME,
  CSRF_HEADER_VALUE,
  requireCustomCsrfHeader,
} from '../src/utils/csrf.js';
import { sendSuccess } from '../src/utils/response.js';

describe('requireCustomCsrfHeader middleware', () => {
  function createApp() {
    const testApp = express();
    testApp.use(requireCustomCsrfHeader);
    testApp.get('/api/v1/auth/me', (_req, res) => sendSuccess(res, { statusCode: 200, message: 'OK' }));
    testApp.post('/api/v1/auth/login', (_req, res) => sendSuccess(res, { statusCode: 200, message: 'OK' }));
    testApp.post('/api/v1/auth/forgot-password', (_req, res) => sendSuccess(res, { statusCode: 200, message: 'OK' }));
    testApp.post('/api/v1/auth/reset-password', (_req, res) => sendSuccess(res, { statusCode: 200, message: 'OK' }));
    testApp.post('/api/v1/staff', (_req, res) => sendSuccess(res, { statusCode: 201, message: 'OK' }));
    testApp.patch('/api/v1/staff/1', (_req, res) => sendSuccess(res, { statusCode: 200, message: 'OK' }));
    testApp.put('/api/v1/staff/1/shifts', (_req, res) => sendSuccess(res, { statusCode: 200, message: 'OK' }));
    testApp.delete('/api/v1/staff/1', (_req, res) => sendSuccess(res, { statusCode: 200, message: 'OK' }));
    return testApp;
  }

  it('allows GET and exempted pre-session POST routes without custom header', async () => {
    const testApp = createApp();
    expect((await request(testApp).get('/api/v1/auth/me')).status).toBe(200);
    expect((await request(testApp).post('/api/v1/auth/login')).status).toBe(200);
    expect((await request(testApp).post('/api/v1/auth/forgot-password')).status).toBe(200);
  });

  it('rejects reset-password and other state-changing routes when X-Requested-With header is missing or wrong', async () => {
    const testApp = createApp();

    for (const reqPromise of [
      request(testApp).post('/api/v1/auth/reset-password'),
      request(testApp).post('/api/v1/staff'),
      request(testApp).patch('/api/v1/staff/1'),
      request(testApp).put('/api/v1/staff/1/shifts'),
      request(testApp).delete('/api/v1/staff/1'),
      request(testApp).post('/api/v1/staff').set(CSRF_HEADER_NAME, 'fetch'),
    ]) {
      const res = await reqPromise;
      expect(res.status).toBe(403);
      expect(res.body).toEqual({
        success: false,
        message: 'Missing or invalid X-Requested-With header',
        code: 'CSRF_VALIDATION_FAILED',
      });
    }
  });

  it('allows state-changing routes when X-Requested-With: XMLHttpRequest is present', async () => {
    const testApp = createApp();
    const res = await request(testApp)
      .post('/api/v1/auth/reset-password')
      .set(CSRF_HEADER_NAME, CSRF_HEADER_VALUE);
    expect(res.status).toBe(200);
  });
});
