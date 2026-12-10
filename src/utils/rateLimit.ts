import { rateLimit, type Options } from 'express-rate-limit';
import { env } from '../config/env.js';

export interface RateLimiterConfig {
  windowMs: number;
  limit: number;
  message?: string;
  skipInTest?: boolean;
  skipSuccessfulRequests?: boolean;
}

/**
 * Creates a standardized express-rate-limit middleware matching the API error contract.
 */
export function createRateLimiter({
  windowMs,
  limit,
  message = 'Too many requests, please try again later.',
  skipInTest = true,
  skipSuccessfulRequests = false,
}: RateLimiterConfig) {
  const options: Partial<Options> = {
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skipSuccessfulRequests,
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
 * Login rate limiter: allows shared clinic IP logins by skipping 2xx responses,
 * while capping failed login attempts at 20 per 15 minutes per IP.
 */
export const loginRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true,
  message: 'Too many failed login attempts, please try again later.',
});

/**
 * Refresh rate limiter: generous enough for 15+ staff sharing one clinic IP.
 */
export const refreshRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  message: 'Too many session refresh requests, please try again later.',
});

/**
 * Password recovery rate limiter for forgot-password and reset-password.
 */
export const passwordRecoveryRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  message: 'Too many password recovery attempts, please try again later.',
});
