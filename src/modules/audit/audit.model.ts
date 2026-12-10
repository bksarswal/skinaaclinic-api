import mongoose, { Schema, type Model } from 'mongoose';
import {
  AUDIT_ACTIONS,
  AUDIT_RESOURCES,
  AUDIT_STATUSES,
  type AuditLogDocumentFields,
} from './audit.types.js';

const auditLogSchema = new Schema<AuditLogDocumentFields>(
  {
    actorId: {
      type: Schema.Types.ObjectId,
      ref: 'Staff',
      default: null,
      immutable: true,
    },
    actorRole: {
      type: String,
      trim: true,
      default: null,
      immutable: true,
    },
    action: {
      type: String,
      enum: AUDIT_ACTIONS,
      required: true,
      immutable: true,
    },
    resource: {
      type: String,
      enum: AUDIT_RESOURCES,
      required: true,
      immutable: true,
    },
    resourceId: {
      type: String,
      trim: true,
      default: null,
      immutable: true,
    },
    status: {
      type: String,
      enum: AUDIT_STATUSES,
      required: true,
      default: 'SUCCESS',
      immutable: true,
    },
    ip: {
      type: String,
      trim: true,
      default: null,
      immutable: true,
    },
    userAgent: {
      type: String,
      trim: true,
      default: null,
      immutable: true,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: undefined,
      immutable: true,
    },
  },
  {
    collection: 'audit_logs',
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  },
);

auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ actorId: 1, createdAt: -1 });
auditLogSchema.index({ resource: 1, resourceId: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ status: 1, createdAt: -1 });

export const AuditLogModel: Model<AuditLogDocumentFields> =
  (mongoose.models['AuditLog'] as Model<AuditLogDocumentFields> | undefined) ??
  mongoose.model<AuditLogDocumentFields>('AuditLog', auditLogSchema);
