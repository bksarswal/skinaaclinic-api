import { Router } from 'express';
import { openApiRegistry } from '../../config/openapi.js';
import {
  loginRateLimiter,
  passwordRecoveryRateLimiter,
  refreshRateLimiter,
} from '../../utils/rateLimit.js';
import { validate } from '../../utils/validate.js';
import * as AuthController from './auth.controller.js';
import { authenticate } from './auth.middleware.js';
import {
  authErrorResponseSchema,
  authMessageSuccessResponseSchema,
  authSessionSuccessResponseSchema,
  changePasswordBodySchema,
  forgotPasswordBodySchema,
  loginBodySchema,
  resetPasswordBodySchema,
} from './auth.validation.js';

const AuthRouter = Router();

openApiRegistry.registerPath({
  method: 'post',
  path: '/api/v1/auth/login',
  summary: 'Login',
  description: 'Authenticates staff credentials and sets httpOnly access and refresh cookies',
  tags: ['Auth'],
  request: {
    body: {
      content: {
        'application/json': {
          schema: loginBodySchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Login successful',
      content: {
        'application/json': {
          schema: authSessionSuccessResponseSchema,
        },
      },
    },
    401: {
      description: 'Invalid credentials or account locked',
      content: {
        'application/json': {
          schema: authErrorResponseSchema,
        },
      },
    },
    429: {
      description: 'Too many authentication attempts',
      content: {
        'application/json': {
          schema: authErrorResponseSchema,
        },
      },
    },
  },
});

AuthRouter.post(
  '/login',
  loginRateLimiter,
  validate({ body: loginBodySchema }),
  AuthController.login,
);

openApiRegistry.registerPath({
  method: 'post',
  path: '/api/v1/auth/refresh',
  summary: 'Refresh session',
  description: 'Rotates the refreshToken cookie and issues fresh httpOnly auth cookies',
  tags: ['Auth'],
  responses: {
    200: {
      description: 'Session refreshed',
      content: {
        'application/json': {
          schema: authSessionSuccessResponseSchema,
        },
      },
    },
    401: {
      description: 'Invalid, expired, or reused refresh token',
      content: {
        'application/json': {
          schema: authErrorResponseSchema,
        },
      },
    },
    429: {
      description: 'Too many authentication attempts',
      content: {
        'application/json': {
          schema: authErrorResponseSchema,
        },
      },
    },
  },
});

AuthRouter.post('/refresh', refreshRateLimiter, AuthController.refresh);

openApiRegistry.registerPath({
  method: 'post',
  path: '/api/v1/auth/logout',
  summary: 'Logout',
  description: 'Revokes the refresh token family and clears auth cookies even if the access token expired',
  tags: ['Auth'],
  responses: {
    200: {
      description: 'Logout successful',
      content: {
        'application/json': {
          schema: authMessageSuccessResponseSchema,
        },
      },
    },
  },
});

AuthRouter.post('/logout', AuthController.logout);

openApiRegistry.registerPath({
  method: 'post',
  path: '/api/v1/auth/forgot-password',
  summary: 'Forgot password',
  description: 'Initiates a password reset flow and returns a uniform response',
  tags: ['Auth'],
  request: {
    body: {
      content: {
        'application/json': {
          schema: forgotPasswordBodySchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Uniform password reset acknowledgement',
      content: {
        'application/json': {
          schema: authMessageSuccessResponseSchema,
        },
      },
    },
    429: {
      description: 'Too many authentication attempts',
      content: {
        'application/json': {
          schema: authErrorResponseSchema,
        },
      },
    },
  },
});

AuthRouter.post(
  '/forgot-password',
  passwordRecoveryRateLimiter,
  validate({ body: forgotPasswordBodySchema }),
  AuthController.forgotPassword,
);

openApiRegistry.registerPath({
  method: 'post',
  path: '/api/v1/auth/reset-password',
  summary: 'Reset password',
  description: 'Redeems a single-use password reset token and revokes active sessions',
  tags: ['Auth'],
  request: {
    body: {
      content: {
        'application/json': {
          schema: resetPasswordBodySchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Password reset successful',
      content: {
        'application/json': {
          schema: authMessageSuccessResponseSchema,
        },
      },
    },
    400: {
      description: 'Invalid or expired reset token',
      content: {
        'application/json': {
          schema: authErrorResponseSchema,
        },
      },
    },
    429: {
      description: 'Too many authentication attempts',
      content: {
        'application/json': {
          schema: authErrorResponseSchema,
        },
      },
    },
  },
});

AuthRouter.post(
  '/reset-password',
  passwordRecoveryRateLimiter,
  validate({ body: resetPasswordBodySchema }),
  AuthController.resetPassword,
);

openApiRegistry.registerPath({
  method: 'post',
  path: '/api/v1/auth/change-password',
  summary: 'Change own password',
  description: 'Changes the authenticated staff member password and rotates current session cookies',
  tags: ['Auth'],
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  request: {
    body: {
      content: {
        'application/json': {
          schema: changePasswordBodySchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Password changed successfully',
      content: {
        'application/json': {
          schema: authSessionSuccessResponseSchema,
        },
      },
    },
    400: {
      description: 'Validation or current password mismatch error',
      content: {
        'application/json': {
          schema: authErrorResponseSchema,
        },
      },
    },
    401: {
      description: 'Authentication required',
      content: {
        'application/json': {
          schema: authErrorResponseSchema,
        },
      },
    },
  },
});

AuthRouter.post(
  '/change-password',
  authenticate,
  validate({ body: changePasswordBodySchema }),
  AuthController.changePassword,
);

openApiRegistry.registerPath({
  method: 'get',
  path: '/api/v1/auth/me',
  summary: 'Get authenticated user',
  description: 'Returns live profile and effective Sprint 1 permissions for the authenticated staff member',
  tags: ['Auth'],
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  responses: {
    200: {
      description: 'Authenticated user retrieved',
      content: {
        'application/json': {
          schema: authSessionSuccessResponseSchema,
        },
      },
    },
    401: {
      description: 'Authentication required',
      content: {
        'application/json': {
          schema: authErrorResponseSchema,
        },
      },
    },
  },
});

AuthRouter.get('/me', authenticate, AuthController.getMe);

export default AuthRouter;
