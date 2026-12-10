import type { ClientSession, Types } from 'mongoose';
import type { PaginationMeta } from '../../utils/pagination.js';

export const AUDIT_RESOURCES = ['auth', 'staff', 'leaves', 'audit'] as const;
export type AuditResource = (typeof AUDIT_RESOURCES)[number];

export const AUDIT_ACTIONS = [
  'OWNER_SEEDED',
  'AUTH_LOGIN_SUCCESS',
  'AUTH_LOGIN_FAILURE',
  'AUTH_LOGOUT',
  'AUTH_TOKEN_REFRESH',
  'AUTH_PASSWORD_CHANGED',
  'AUTH_FORGOT_PASSWORD_REQUESTED',
  'AUTH_PASSWORD_RESET_COMPLETED',
  'STAFF_CREATED',
  'STAFF_UPDATED',
  'STAFF_ROLE_CHANGED',
  'STAFF_DEACTIVATED',
  'STAFF_ACTIVATED',
  'STAFF_DELETED',
  'STAFF_PASSWORD_RESET',
  'LEAVE_CREATED',
  'LEAVE_CANCELLED',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const AUDIT_STATUSES = ['SUCCESS', 'FAILURE'] as const;
export type AuditStatus = (typeof AUDIT_STATUSES)[number];

export interface AuditLogDocumentFields {
  actorId: Types.ObjectId | null;
  actorRole: string | null;
  action: AuditAction;
  resource: AuditResource;
  resourceId: string | null;
  status: AuditStatus;
  ip: string | null;
  userAgent: string | null;
  metadata?: Record<string, unknown>;
  createdAt: Date;
}

export interface RecordAuditInput {
  actorId?: string | Types.ObjectId | null;
  actorRole?: string | null;
  action: AuditAction;
  resource: AuditResource;
  resourceId?: string | Types.ObjectId | null;
  status?: AuditStatus;
  ip?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
  session?: ClientSession;
}

export interface AuditLogListFilters {
  actorId?: string;
  action?: AuditAction;
  resource?: AuditResource;
  status?: AuditStatus;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export interface AuditLogItem {
  id: string;
  actorId: string | null;
  actorRole: string | null;
  action: AuditAction;
  resource: AuditResource;
  resourceId: string | null;
  status: AuditStatus;
  ip: string | null;
  userAgent: string | null;
  metadata?: Record<string, unknown>;
  createdAt: Date;
}

export interface AuditLogListResult {
  items: AuditLogItem[];
  meta: PaginationMeta;
}
