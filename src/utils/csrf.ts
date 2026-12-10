import type { NextFunction, Request, Response } from 'express';
import { CatchError, TryError } from './error.js';

export const CSRF_HEADER_NAME = 'X-Requested-With';
export const CSRF_HEADER_VALUE = 'XMLHttpRequest';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Only unauthenticated pre-session auth entry points are exempt from the custom CSRF header.
const CSRF_EXEMPT_POST_PATHS = new Set([
  '/api/v1/auth/login',
  '/api/v1/auth/forgot-password',
]);

/**
 * Custom-header CSRF protection for cookie-authenticated state-changing requests.
 * Requires `X-Requested-With: XMLHttpRequest` on POST, PATCH, PUT, and DELETE routes
 * except explicitly justified unauthenticated pre-session auth endpoints.
 */
export function requireCustomCsrfHeader(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (SAFE_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  const normalizedPath = (req.originalUrl.split('?')[0] ?? req.path).replace(/\/+$/, '') || '/';
  if (req.method.toUpperCase() === 'POST' && CSRF_EXEMPT_POST_PATHS.has(normalizedPath)) {
    next();
    return;
  }

  const headerValue = req.get(CSRF_HEADER_NAME);
  if (headerValue !== CSRF_HEADER_VALUE) {
    CatchError(
      TryError(`Missing or invalid ${CSRF_HEADER_NAME} header`, 403, 'CSRF_VALIDATION_FAILED'),
      res,
    );
    return;
  }

  next();
}
