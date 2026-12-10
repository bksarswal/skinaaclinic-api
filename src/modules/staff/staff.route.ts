import { Router } from 'express';
import { openApiRegistry } from '../../config/openapi.js';
import { validate } from '../../utils/validate.js';
import {
  authenticate,
  authorize,
  authorizeRoleChangeIfPresent,
} from '../auth/auth.middleware.js';
import * as StaffController from './staff.controller.js';
import {
  adminResetPasswordBodySchema,
  createLeaveBodySchema,
  createStaffBodySchema,
  listLeavesQuerySchema,
  listStaffQuerySchema,
  staffErrorResponseSchema,
  staffIdParamsSchema,
  staffLeaveListSuccessResponseSchema,
  staffLeaveParamsSchema,
  staffLeaveSingleSuccessResponseSchema,
  staffListSuccessResponseSchema,
  staffMessageSuccessResponseSchema,
  staffSingleSuccessResponseSchema,
  updateShiftsBodySchema,
  updateStaffBodySchema,
} from './staff.validation.js';

const StaffRouter = Router();

const authSecurity: Array<Record<string, string[]>> = [{ bearerAuth: [] }, { cookieAuth: [] }];

openApiRegistry.registerPath({
  method: 'post',
  path: '/api/v1/staff',
  summary: 'Create staff member',
  description: 'Creates a staff account with a temporary password (OWNER/ADMIN subject to role hierarchy)',
  tags: ['Staff'],
  security: authSecurity,
  request: {
    body: {
      content: {
        'application/json': {
          schema: createStaffBodySchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'Staff member created',
      content: { 'application/json': { schema: staffSingleSuccessResponseSchema } },
    },
    401: {
      description: 'Authentication required',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    403: {
      description: 'Insufficient permissions',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    409: {
      description: 'Duplicate email or phone',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    422: {
      description: 'Validation failed',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
  },
});

StaffRouter.post(
  '/',
  authenticate,
  authorize('staff', 'create'),
  validate({ body: createStaffBodySchema }),
  StaffController.createStaff,
);

openApiRegistry.registerPath({
  method: 'get',
  path: '/api/v1/staff',
  summary: 'List staff',
  description: 'Lists staff with role-based field projection (full for OWNER/ADMIN, doctors only for RECEPTIONIST/TELECALLER/DOCTOR)',
  tags: ['Staff'],
  security: authSecurity,
  request: {
    query: listStaffQuerySchema,
  },
  responses: {
    200: {
      description: 'Staff list retrieved',
      content: { 'application/json': { schema: staffListSuccessResponseSchema } },
    },
    401: {
      description: 'Authentication required',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    403: {
      description: 'Insufficient permissions',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    422: {
      description: 'Validation failed',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
  },
});

StaffRouter.get(
  '/',
  authenticate,
  authorize('staff', 'read'),
  validate({ query: listStaffQuerySchema }),
  StaffController.listStaff,
);

openApiRegistry.registerPath({
  method: 'get',
  path: '/api/v1/staff/{id}',
  summary: 'Get staff member by ID',
  description: 'Returns a single staff record with role-based visibility and field projection',
  tags: ['Staff'],
  security: authSecurity,
  request: {
    params: staffIdParamsSchema,
  },
  responses: {
    200: {
      description: 'Staff member retrieved',
      content: { 'application/json': { schema: staffSingleSuccessResponseSchema } },
    },
    401: {
      description: 'Authentication required',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    403: {
      description: 'Insufficient permissions',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    404: {
      description: 'Staff member not found',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    422: {
      description: 'Validation failed',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
  },
});

StaffRouter.get(
  '/:id',
  authenticate,
  authorize('staff', 'read'),
  validate({ params: staffIdParamsSchema }),
  StaffController.getStaffById,
);

openApiRegistry.registerPath({
  method: 'patch',
  path: '/api/v1/staff/{id}',
  summary: 'Update staff member',
  description: 'Updates staff profile, role, active state, or shifts (subject to hierarchy and last-OWNER guard)',
  tags: ['Staff'],
  security: authSecurity,
  request: {
    params: staffIdParamsSchema,
    body: {
      content: {
        'application/json': {
          schema: updateStaffBodySchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Staff member updated',
      content: { 'application/json': { schema: staffSingleSuccessResponseSchema } },
    },
    401: {
      description: 'Authentication required',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    403: {
      description: 'Insufficient permissions',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    404: {
      description: 'Staff member not found',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    409: {
      description: 'Duplicate email/phone or last-OWNER guard',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    422: {
      description: 'Validation failed',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
  },
});

StaffRouter.patch(
  '/:id',
  authenticate,
  authorize('staff', 'update'),
  validate({ params: staffIdParamsSchema, body: updateStaffBodySchema }),
  authorizeRoleChangeIfPresent,
  StaffController.updateStaff,
);

openApiRegistry.registerPath({
  method: 'delete',
  path: '/api/v1/staff/{id}',
  summary: 'Soft-delete staff member',
  description: 'Soft-deletes a staff member and revokes active sessions (cannot self-delete or delete last OWNER)',
  tags: ['Staff'],
  security: authSecurity,
  request: {
    params: staffIdParamsSchema,
  },
  responses: {
    200: {
      description: 'Staff member deleted',
      content: { 'application/json': { schema: staffMessageSuccessResponseSchema } },
    },
    401: {
      description: 'Authentication required',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    403: {
      description: 'Insufficient permissions',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    404: {
      description: 'Staff member not found',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    409: {
      description: 'Last-OWNER guard triggered',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    422: {
      description: 'Validation failed',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
  },
});

StaffRouter.delete(
  '/:id',
  authenticate,
  authorize('staff', 'delete'),
  validate({ params: staffIdParamsSchema }),
  StaffController.deleteStaff,
);

openApiRegistry.registerPath({
  method: 'put',
  path: '/api/v1/staff/{id}/shifts',
  summary: 'Update staff shifts',
  description: 'Replaces weekly IST shifts for a staff member, rejecting overlaps within a day',
  tags: ['Staff'],
  security: authSecurity,
  request: {
    params: staffIdParamsSchema,
    body: {
      content: {
        'application/json': {
          schema: updateShiftsBodySchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Shifts updated',
      content: { 'application/json': { schema: staffSingleSuccessResponseSchema } },
    },
    401: {
      description: 'Authentication required',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    403: {
      description: 'Insufficient permissions',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    404: {
      description: 'Staff member not found',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    422: {
      description: 'Validation failed',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
  },
});

StaffRouter.put(
  '/:id/shifts',
  authenticate,
  authorize('staff', 'manage_shifts'),
  validate({ params: staffIdParamsSchema, body: updateShiftsBodySchema }),
  StaffController.updateShifts,
);

openApiRegistry.registerPath({
  method: 'post',
  path: '/api/v1/staff/{id}/reset-password',
  summary: 'Admin reset staff password',
  description: 'Sets a temporary password, requires change on next login, and revokes sessions',
  tags: ['Staff'],
  security: authSecurity,
  request: {
    params: staffIdParamsSchema,
    body: {
      content: {
        'application/json': {
          schema: adminResetPasswordBodySchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Password reset successfully',
      content: { 'application/json': { schema: staffSingleSuccessResponseSchema } },
    },
    401: {
      description: 'Authentication required',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    403: {
      description: 'Insufficient permissions',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    404: {
      description: 'Staff member not found',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    422: {
      description: 'Validation failed',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
  },
});

StaffRouter.post(
  '/:id/reset-password',
  authenticate,
  authorize('staff', 'reset_password'),
  validate({ params: staffIdParamsSchema, body: adminResetPasswordBodySchema }),
  StaffController.adminResetPassword,
);

openApiRegistry.registerPath({
  method: 'post',
  path: '/api/v1/staff/{id}/leaves',
  summary: 'Create staff leave',
  description: 'Creates an immediately APPROVED leave using IST YYYY-MM-DD strings and optional HH:mm times',
  tags: ['Staff'],
  security: authSecurity,
  request: {
    params: staffIdParamsSchema,
    body: {
      content: {
        'application/json': {
          schema: createLeaveBodySchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'Leave created',
      content: { 'application/json': { schema: staffLeaveSingleSuccessResponseSchema } },
    },
    401: {
      description: 'Authentication required',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    403: {
      description: 'Insufficient permissions',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    404: {
      description: 'Staff member not found',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    409: {
      description: 'Leave overlaps with an existing approved leave',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    422: {
      description: 'Validation failed',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
  },
});

StaffRouter.post(
  '/:id/leaves',
  authenticate,
  authorize('leaves', 'create'),
  validate({ params: staffIdParamsSchema, body: createLeaveBodySchema }),
  StaffController.createLeave,
);

openApiRegistry.registerPath({
  method: 'get',
  path: '/api/v1/staff/{id}/leaves',
  summary: 'List staff leaves',
  description: 'Lists leaves for a staff member (OWNER/ADMIN any staff; DOCTOR own leaves only)',
  tags: ['Staff'],
  security: authSecurity,
  request: {
    params: staffIdParamsSchema,
    query: listLeavesQuerySchema,
  },
  responses: {
    200: {
      description: 'Leaves retrieved',
      content: { 'application/json': { schema: staffLeaveListSuccessResponseSchema } },
    },
    401: {
      description: 'Authentication required',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    403: {
      description: 'Insufficient permissions',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    422: {
      description: 'Validation failed',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
  },
});

StaffRouter.get(
  '/:id/leaves',
  authenticate,
  authorize('leaves', 'read'),
  validate({ params: staffIdParamsSchema, query: listLeavesQuerySchema }),
  StaffController.listLeaves,
);

openApiRegistry.registerPath({
  method: 'patch',
  path: '/api/v1/staff/{id}/leaves/{leaveId}/cancel',
  summary: 'Cancel staff leave',
  description: 'Cancels an existing approved leave for a staff member',
  tags: ['Staff'],
  security: authSecurity,
  request: {
    params: staffLeaveParamsSchema,
  },
  responses: {
    200: {
      description: 'Leave cancelled',
      content: { 'application/json': { schema: staffLeaveSingleSuccessResponseSchema } },
    },
    401: {
      description: 'Authentication required',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    403: {
      description: 'Insufficient permissions',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    404: {
      description: 'Leave not found',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
    422: {
      description: 'Validation failed',
      content: { 'application/json': { schema: staffErrorResponseSchema } },
    },
  },
});

StaffRouter.patch(
  '/:id/leaves/:leaveId/cancel',
  authenticate,
  authorize('leaves', 'cancel'),
  validate({ params: staffLeaveParamsSchema }),
  StaffController.cancelLeave,
);

export default StaffRouter;
