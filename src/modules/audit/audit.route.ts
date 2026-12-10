import { Router } from 'express';
import { openApiRegistry } from '../../config/openapi.js';
import { validate } from '../../utils/validate.js';
import { authenticate, authorize } from '../auth/auth.middleware.js';
import * as AuditController from './audit.controller.js';
import {
  auditErrorResponseSchema,
  auditLogListSuccessResponseSchema,
  listAuditLogsQuerySchema,
} from './audit.validation.js';

const AuditRouter = Router();

const authSecurity: Array<Record<string, string[]>> = [{ bearerAuth: [] }, { cookieAuth: [] }];

openApiRegistry.registerPath({
  method: 'get',
  path: '/api/v1/audit',
  summary: 'List audit logs',
  description: 'Queries append-only security and domain audit logs (OWNER/ADMIN only)',
  tags: ['Audit'],
  security: authSecurity,
  request: {
    query: listAuditLogsQuerySchema,
  },
  responses: {
    200: {
      description: 'Audit logs retrieved',
      content: { 'application/json': { schema: auditLogListSuccessResponseSchema } },
    },
    401: {
      description: 'Authentication required',
      content: { 'application/json': { schema: auditErrorResponseSchema } },
    },
    403: {
      description: 'Insufficient permissions',
      content: { 'application/json': { schema: auditErrorResponseSchema } },
    },
    422: {
      description: 'Validation failed',
      content: { 'application/json': { schema: auditErrorResponseSchema } },
    },
  },
});

AuditRouter.get(
  '/',
  authenticate,
  authorize('audit', 'read'),
  validate({ query: listAuditLogsQuerySchema }),
  AuditController.listAuditLogs,
);

export default AuditRouter;
