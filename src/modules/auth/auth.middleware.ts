import type { NextFunction, Request, Response } from 'express';
import { CatchError, TryError } from '../../utils/error.js';
import * as StaffService from '../staff/staff.service.js';
import { hasPermission } from './auth.permissions.js';
import { verifyAccessToken } from './auth.service.js';
import type {
  AuthenticatedStaff,
  PermissionAction,
  PermissionResource,
} from './auth.types.js';

function extractAccessToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      return token;
    }
  }

  const cookies = req.cookies as Record<string, unknown> | undefined;
  const cookieToken = cookies?.['accessToken'];
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }

  return null;
}

function isAllowedDuringMustChangePassword(req: Request): boolean {
  const rawPath = req.originalUrl.split('?')[0] ?? req.path;
  const normalizedPath = rawPath.replace(/\/+$/, '') || '/';

  if (req.method === 'POST') {
    return (
      normalizedPath === '/api/v1/auth/change-password' ||
      normalizedPath === '/api/v1/auth/logout' ||
      normalizedPath === '/auth/change-password' ||
      normalizedPath === '/auth/logout' ||
      normalizedPath === '/change-password' ||
      normalizedPath === '/logout'
    );
  }

  if (req.method === 'GET') {
    return (
      normalizedPath === '/api/v1/auth/me' ||
      normalizedPath === '/auth/me' ||
      normalizedPath === '/me'
    );
  }

  return false;
}

/**
 * Authenticates requests via accessToken cookie or Authorization Bearer header,
 * loads the live staff record from StaffService, and enforces mustChangePassword.
 */
export async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = extractAccessToken(req);
    if (!token) {
      throw TryError('Authentication required', 401, 'UNAUTHORIZED');
    }

    const payload = verifyAccessToken(token);
    const staff = await StaffService.findByIdForAuth(payload.sub);

    if (!staff) {
      throw TryError('Authentication failed', 401, 'UNAUTHORIZED');
    }

    if (!staff.isActive) {
      throw TryError('Account is disabled', 403, 'ACCOUNT_DISABLED');
    }

    if (staff.mustChangePassword && !isAllowedDuringMustChangePassword(req)) {
      throw TryError(
        'You must change your temporary password before continuing',
        403,
        'PASSWORD_CHANGE_REQUIRED',
      );
    }

    const authStaff: AuthenticatedStaff = {
      id: staff.id,
      fullName: staff.fullName,
      email: staff.email,
      role: staff.role,
      mustChangePassword: staff.mustChangePassword,
    };

    res.locals['auth'] = authStaff;
    next();
  }
  catch (err: unknown)
  {
    CatchError(err, res);
  }
}

/**
 * Retrieves the authenticated staff context set by authenticate middleware.
 */
export function getAuthStaff(res: Response): AuthenticatedStaff {
  const auth = res.locals['auth'] as AuthenticatedStaff | undefined;
  if (!auth) {
    throw TryError('Authentication required', 401, 'UNAUTHORIZED');
  }
  return auth;
}

/**
 * Authorizes a request against the RBAC matrix using the live role loaded from DB.
 */
export function authorize(resource: PermissionResource, action: PermissionAction) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    try {
      const auth = getAuthStaff(res);
      if (!hasPermission(auth.role, resource, action)) {
        throw TryError('Forbidden: insufficient permissions', 403, 'FORBIDDEN');
      }
      next();
    }
    catch (err: unknown)
    {
      CatchError(err, res);
    }
  };
}

/**
 * Enforces staff:change_role permission when the request body includes a role change.
 */
export function authorizeRoleChangeIfPresent(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  try {
    const body = req.body as Record<string, unknown> | undefined;
    if (body && body['role'] !== undefined) {
      const auth = getAuthStaff(res);
      if (!hasPermission(auth.role, 'staff', 'change_role')) {
        throw TryError('Forbidden: insufficient permissions', 403, 'FORBIDDEN');
      }
    }
    next();
  }
  catch (err: unknown)
  {
    CatchError(err, res);
  }
}
