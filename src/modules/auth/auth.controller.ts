import type { CookieOptions, Request, Response } from 'express';
import { env } from '../../config/env.js';
import { CatchError } from '../../utils/error.js';
import { sendSuccess } from '../../utils/response.js';
import { getValidated } from '../../utils/validate.js';
import { getAuthStaff } from './auth.middleware.js';
import * as AuthService from './auth.service.js';
import type { AuthSessionResult } from './auth.types.js';
import type {
  ChangePasswordBody,
  ForgotPasswordBody,
  LoginBody,
  ResetPasswordBody,
} from './auth.validation.js';

const REFRESH_COOKIE_PATH = '/api/v1/auth';

function isSecureCookie(): boolean {
  return (process.env['NODE_ENV'] ?? env.NODE_ENV) === 'production' || env.COOKIE_SAMESITE === 'none';
}

function getBaseCookieOptions(path: string): CookieOptions {
  return {
    httpOnly: true,
    secure: isSecureCookie(),
    sameSite: env.COOKIE_SAMESITE,
    path,
  };
}

function setAuthCookies(res: Response, session: AuthSessionResult): void {
  res.cookie('accessToken', session.accessToken, {
    ...getBaseCookieOptions('/'),
    maxAge: session.accessMaxAgeMs,
  });
  res.cookie('refreshToken', session.refreshToken, {
    ...getBaseCookieOptions(REFRESH_COOKIE_PATH),
    maxAge: session.refreshMaxAgeMs,
  });
}

function clearAuthCookies(res: Response): void {
  res.clearCookie('accessToken', getBaseCookieOptions('/'));
  res.clearCookie('refreshToken', getBaseCookieOptions(REFRESH_COOKIE_PATH));
}

function getRequestContext(req: Request) {
  return {
    ip: req.ip ?? null,
    userAgent: req.get('user-agent') ?? null,
  };
}

function getRefreshTokenCookie(req: Request): string | undefined {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const token = cookies?.['refreshToken'];
  return typeof token === 'string' && token.trim() ? token : undefined;
}

/**
 * Authenticates a staff member and sets httpOnly access and refresh cookies.
 */
export const login = async (req: Request, res: Response): Promise<Response | void> => {
  try {
    const { body } = getValidated<LoginBody>(res);
    const session = await AuthService.login({
      email: body.email,
      password: body.password,
      context: getRequestContext(req),
    });
    setAuthCookies(res, session);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Login successful',
      data: { user: session.user },
    });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};

/**
 * Rotates the refresh token cookie and issues fresh access and refresh cookies.
 */
export const refresh = async (req: Request, res: Response): Promise<Response | void> => {
  try {
    const refreshToken = getRefreshTokenCookie(req);
    const session = await AuthService.refresh(refreshToken, getRequestContext(req));
    setAuthCookies(res, session);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Session refreshed',
      data: { user: session.user },
    });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};

/**
 * Revokes the refresh token family and clears both auth cookies.
 */
export const logout = async (req: Request, res: Response): Promise<Response | void> => {
  try {
    const refreshToken = getRefreshTokenCookie(req);
    await AuthService.logout(refreshToken, getRequestContext(req));
    clearAuthCookies(res);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Logout successful',
    });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};

/**
 * Initiates a password reset request with a uniform response to prevent email enumeration.
 */
export const forgotPassword = async (req: Request, res: Response): Promise<Response | void> => {
  try {
    const { body } = getValidated<ForgotPasswordBody>(res);
    const result = await AuthService.forgotPassword(body.email, getRequestContext(req));
    return sendSuccess(res, {
      statusCode: 200,
      message: result.message,
    });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};

/**
 * Redeems a single-use password reset token and clears auth cookies.
 */
export const resetPassword = async (req: Request, res: Response): Promise<Response | void> => {
  try {
    const { body } = getValidated<ResetPasswordBody>(res);
    await AuthService.resetPassword(body.token, body.newPassword, getRequestContext(req));
    clearAuthCookies(res);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Password reset successful',
    });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};

/**
 * Changes the authenticated staff member's own password and issues fresh session cookies.
 */
export const changePassword = async (req: Request, res: Response): Promise<Response | void> => {
  try {
    const auth = getAuthStaff(res);
    const { body } = getValidated<ChangePasswordBody>(res);
    const session = await AuthService.changePassword(
      auth.id,
      body.currentPassword,
      body.newPassword,
      getRequestContext(req),
    );
    setAuthCookies(res, session);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Password changed successfully',
      data: { user: session.user },
    });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};

/**
 * Returns the authenticated staff member's live profile and effective Sprint 1 permissions.
 */
export const getMe = async (_req: Request, res: Response): Promise<Response | void> => {
  try {
    const auth = getAuthStaff(res);
    const user = await AuthService.getMe(auth.id);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Authenticated user retrieved',
      data: { user },
    });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};
