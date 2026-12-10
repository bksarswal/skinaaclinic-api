import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import { errorHandler, TryError, CatchError } from '../src/utils/error.js';

function createMockResponse() {
  const res = {} as unknown as Response;
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

describe('Error Handling Utilities', () => {
  const originalEnv = process.env['NODE_ENV'];

  afterEach(() => {
    process.env['NODE_ENV'] = originalEnv;
    vi.restoreAllMocks();
  });

  it('TryError stores status, details, and code', () => {
    const details = { field: 'email', reason: 'invalid' };
    const err = TryError(
      'Validation failed',
      422,
      'CUSTOM_VALIDATION',
      details,
    );

    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe('Validation failed');
    expect(err.status).toBe(422);
    expect(err.details).toEqual(details);
    expect(err.code).toBe('CUSTOM_VALIDATION');
  });

  it('CatchError sends {success: false, message, code} with default code (404 -> NOT_FOUND)', () => {
    const res = createMockResponse();
    const err = TryError('Page not found', 404);

    CatchError(err, res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: 'Page not found',
      code: 'NOT_FOUND',
    });
  });

  it('CatchError sends custom code and errors from TryError', () => {
    const res = createMockResponse();
    const details = { item: '123' };
    const err = TryError('Conflict occurred', 409, 'ITEM_CONFLICT', details);

    CatchError(err, res);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: 'Conflict occurred',
      code: 'ITEM_CONFLICT',
      errors: details,
    });
  });

  it("production masks a generic 500 as 'Internal Server Error'", () => {
    process.env['NODE_ENV'] = 'production';
    const res = createMockResponse();
    const err = new Error('Sensitive database connection failed');

    CatchError(err, res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: 'Internal Server Error',
      code: 'INTERNAL_SERVER_ERROR',
    });
  });

  it('production keeps a 401 message', () => {
    process.env['NODE_ENV'] = 'production';
    const res = createMockResponse();
    const err = TryError('Token expired', 401);

    CatchError(err, res);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: 'Token expired',
      code: 'UNAUTHORIZED',
    });
  });

  it('CatchError handles non-Error value by returning 500', () => {
    const res = createMockResponse();

    CatchError('Unexpected string thrown', res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: 'Internal Server Error',
      code: 'INTERNAL_SERVER_ERROR',
    });
  });

  it('errorHandler middleware delegates to CatchError', () => {
    const req = { method: 'GET', originalUrl: '/test' } as Request;
    const res = createMockResponse();
    const next = vi.fn() as unknown as NextFunction;
    const err = TryError('Forbidden', 403);

    errorHandler(err, req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: 'Forbidden',
      code: 'FORBIDDEN',
    });
  });
});
