import { rateLimit, type Options } from 'express-rate-limit';
import { env } from '../config/env.js';

export interface RateLimiterConfig {
  windowMs: number;
  limit: number;
  message?: string;
  skipInTest?: boolean;
}

/**
 * Creates a standardized express-rate-limit middleware matching the API error contract.
 */
export function createRateLimiter({
  windowMs,
  limit,
  message = 'Too many requests, please try again later.',
  skipInTest = true,
}: RateLimiterConfig) {
  const options: Partial<Options> = {
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      success: false,
      message,
      code: 'TOO_MANY_REQUESTS',
    },
  };

  if (skipInTest) {
    options.skip = () =>
      env.NODE_ENV === 'test' && process.env['ENABLE_RATE_LIMIT_IN_TEST'] !== 'true';
  }

  return rateLimit(options);
}

/**
 * Global rate limiter applied across all routes.
 */
export const globalLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 1000,
  skipInTest: false,
});

/**
 * Stricter rate limiter for sensitive authentication endpoints.
 */
export const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  message: 'Too many authentication attempts, please try again later.',
});
