import { describe, it, expect, vi, afterEach } from 'vitest';
import mongoose from 'mongoose';
import { getHealth } from '../src/modules/health/health.service.js';

describe('HealthService.getHealth()', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns healthy data when database is connected', () => {
    vi.spyOn(mongoose.connection, 'readyState', 'get').mockReturnValue(1);
    const result = getHealth();
    expect(result).toEqual({
      status: 'healthy',
      uptime: expect.any(Number),
      db: 'connected',
    });
  });

  it('throws a 503 TryError with SERVICE_UNAVAILABLE and unhealthy details when disconnected', () => {
    vi.spyOn(mongoose.connection, 'readyState', 'get').mockReturnValue(0);
    expect(() => getHealth()).toThrow(
      expect.objectContaining({
        message: 'Database is not connected',
        status: 503,
        code: 'SERVICE_UNAVAILABLE',
        details: {
          status: 'unhealthy',
          uptime: expect.any(Number),
          db: 'disconnected',
        },
      }),
    );
  });
});
