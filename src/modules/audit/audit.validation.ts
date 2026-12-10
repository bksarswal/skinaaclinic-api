import { z } from 'zod';
import { istDateStringSchema } from '../../utils/date.js';
import {
  paginationMetaSchema,
  paginationQuerySchema,
} from '../../utils/pagination.js';
import { objectIdSchema } from '../../utils/validate.js';
import {
  AUDIT_ACTIONS,
  AUDIT_RESOURCES,
  AUDIT_STATUSES,
} from './audit.types.js';

export const listAuditLogsQuerySchema = paginationQuerySchema
  .extend({
    actorId: objectIdSchema.optional(),
    action: z.enum(AUDIT_ACTIONS).optional(),
    resource: z.enum(AUDIT_RESOURCES).optional(),
    status: z.enum(AUDIT_STATUSES).optional(),
    from: istDateStringSchema.optional(),
    to: istDateStringSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.from && data.to && data.to < data.from) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['to'],
        message: 'to date cannot be before from date',
      });
    }
  });

export const auditLogItemSchema = z.object({
  id: z.string(),
  actorId: z.string().nullable(),
  actorRole: z.string().nullable(),
  action: z.enum(AUDIT_ACTIONS),
  resource: z.enum(AUDIT_RESOURCES),
  resourceId: z.string().nullable(),
  status: z.enum(AUDIT_STATUSES),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  createdAt: z.string(),
});

export const auditLogListSuccessResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
  data: z.object({
    items: z.array(auditLogItemSchema),
    meta: paginationMetaSchema,
  }),
});

export const auditErrorResponseSchema = z.object({
  success: z.literal(false),
  message: z.string(),
  code: z.string(),
  errors: z.unknown().optional(),
});

export type ListAuditLogsQuery = z.infer<typeof listAuditLogsQuerySchema>;
