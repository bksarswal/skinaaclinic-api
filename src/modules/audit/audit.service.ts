import { Types } from 'mongoose';
import { istDateRangeToUtc } from '../../utils/date.js';
import { TryError } from '../../utils/error.js';
import { logger } from '../../utils/logger.js';
import {
  buildPaginationMeta,
  getPagination,
  paginationQuerySchema,
} from '../../utils/pagination.js';
import { AuditLogModel } from './audit.model.js';
import type {
  AuditLogDocumentFields,
  AuditLogItem,
  AuditLogListFilters,
  AuditLogListResult,
  RecordAuditInput,
} from './audit.types.js';

const SENSITIVE_KEY_PATTERN = /password|token|hash|secret|authorization|cookie/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

function sanitizeValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }

  if (value instanceof Date || value instanceof Types.ObjectId || value instanceof RegExp) {
    return value;
  }

  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, seen));
  }

  if (!isPlainObject(value)) {
    return value;
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, entryValue] of Object.entries(value)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      continue;
    }
    if (entryValue === undefined) {
      continue;
    }
    sanitized[key] = sanitizeValue(entryValue, seen);
  }

  return sanitized;
}

/**
 * Recursively removes keys matching password, token, hash, or secret (case-insensitive) from metadata.
 */
export function sanitizeMetadata(
  metadata?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!metadata) {
    return undefined;
  }
  return sanitizeValue(metadata, new WeakSet<object>()) as Record<string, unknown>;
}

function toAuditLogItem(
  doc: AuditLogDocumentFields & { _id: Types.ObjectId },
): AuditLogItem {
  return {
    id: doc._id.toString(),
    actorId: doc.actorId ? doc.actorId.toString() : null,
    actorRole: doc.actorRole ?? null,
    action: doc.action,
    resource: doc.resource,
    resourceId: doc.resourceId ?? null,
    status: doc.status,
    ip: doc.ip ?? null,
    userAgent: doc.userAgent ?? null,
    ...(doc.metadata !== undefined ? { metadata: doc.metadata } : {}),
    createdAt: doc.createdAt,
  };
}

function parseObjectId(id: string | Types.ObjectId | null | undefined, field: string): Types.ObjectId | null {
  if (id === undefined || id === null) {
    return null;
  }
  if (id instanceof Types.ObjectId) {
    return id;
  }
  if (!Types.ObjectId.isValid(id)) {
    throw TryError(`Invalid ${field}`, 400, 'INVALID_ID');
  }
  return new Types.ObjectId(id);
}

/**
 * Appends an immutable audit log entry, optionally inside an active Mongoose transaction session.
 */
export async function record(input: RecordAuditInput): Promise<AuditLogItem> {
  const actorObjectId = parseObjectId(input.actorId, 'actorId');
  const sanitizedMetadata = sanitizeMetadata(input.metadata);
  const resourceId =
    input.resourceId === undefined || input.resourceId === null
      ? null
      : input.resourceId instanceof Types.ObjectId
        ? input.resourceId.toString()
        : input.resourceId;

  const payload = {
    actorId: actorObjectId,
    actorRole: input.actorRole ?? null,
    action: input.action,
    resource: input.resource,
    resourceId,
    status: input.status ?? 'SUCCESS',
    ip: input.ip ?? null,
    userAgent: input.userAgent ?? null,
    ...(sanitizedMetadata !== undefined ? { metadata: sanitizedMetadata } : {}),
  };

  const options = input.session ? { session: input.session } : undefined;
  const createdDocs = await AuditLogModel.create([payload], options);
  const created = createdDocs[0];

  if (!created) {
    throw TryError('Failed to create audit log', 500, 'AUDIT_CREATE_FAILED');
  }

  return toAuditLogItem(created);
}

/**
 * Best-effort standalone audit log write for non-transactional events (e.g. login failure).
 * Logs persistence failures without breaking the caller request.
 */
export async function recordSafe(input: RecordAuditInput): Promise<void> {
  try {
    await record(input);
  }
  catch (err: unknown)
  {
    logger.error({ err, action: input.action, resource: input.resource }, 'Failed to write standalone audit log');
  }
}

/**
 * Queries audit logs with filters and pagination, ordered newest first.
 */
export async function list(filters: AuditLogListFilters = {}): Promise<AuditLogListResult> {
  const parsedPagination = paginationQuerySchema.parse({
    page: filters.page,
    limit: filters.limit,
  });
  const { page, limit, skip } = getPagination(parsedPagination);

  const queryFilter: Record<string, unknown> = {};

  if (filters.actorId !== undefined) {
    queryFilter['actorId'] = parseObjectId(filters.actorId, 'actorId');
  }
  if (filters.action !== undefined) {
    queryFilter['action'] = filters.action;
  }
  if (filters.resource !== undefined) {
    queryFilter['resource'] = filters.resource;
  }
  if (filters.status !== undefined) {
    queryFilter['status'] = filters.status;
  }

  if (filters.from !== undefined && filters.to !== undefined) {
    const { start, end } = istDateRangeToUtc(filters.from, filters.to);
    queryFilter['createdAt'] = { $gte: start, $lte: end };
  }
  else if (filters.from !== undefined)
  {
    const { start } = istDateRangeToUtc(filters.from, filters.from);
    queryFilter['createdAt'] = { $gte: start };
  }
  else if (filters.to !== undefined)
  {
    const { end } = istDateRangeToUtc(filters.to, filters.to);
    queryFilter['createdAt'] = { $lte: end };
  }

  const [docs, total] = await Promise.all([
    AuditLogModel.find(queryFilter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    AuditLogModel.countDocuments(queryFilter),
  ]);

  return {
    items: docs.map(toAuditLogItem),
    meta: buildPaginationMeta(total, page, limit),
  };
}
