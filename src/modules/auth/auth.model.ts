import mongoose, { Schema, type Model } from 'mongoose';
import type {
  PasswordResetTokenDocumentFields,
  RefreshTokenDocumentFields,
} from './auth.types.js';

const refreshTokenSchema = new Schema<RefreshTokenDocumentFields>(
  {
    staffId: {
      type: Schema.Types.ObjectId,
      ref: 'Staff',
      required: true,
    },
    familyId: {
      type: String,
      required: true,
      trim: true,
    },
    tokenHash: {
      type: String,
      required: true,
    },
    replacedByTokenHash: {
      type: String,
      default: null,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
    revokedReason: {
      type: String,
      default: null,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    ip: {
      type: String,
      default: null,
    },
    userAgent: {
      type: String,
      default: null,
    },
  },
  {
    collection: 'refresh_tokens',
    timestamps: true,
    versionKey: false,
  },
);

refreshTokenSchema.index({ tokenHash: 1 }, { unique: true });
refreshTokenSchema.index({ familyId: 1, revokedAt: 1 });
refreshTokenSchema.index({ staffId: 1, revokedAt: 1 });
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const passwordResetTokenSchema = new Schema<PasswordResetTokenDocumentFields>(
  {
    staffId: {
      type: Schema.Types.ObjectId,
      ref: 'Staff',
      required: true,
    },
    tokenHash: {
      type: String,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    usedAt: {
      type: Date,
      default: null,
    },
  },
  {
    collection: 'password_reset_tokens',
    timestamps: true,
    versionKey: false,
  },
);

passwordResetTokenSchema.index({ tokenHash: 1 }, { unique: true });
passwordResetTokenSchema.index({ staffId: 1, usedAt: 1 });
passwordResetTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RefreshTokenModel: Model<RefreshTokenDocumentFields> =
  (mongoose.models['RefreshToken'] as Model<RefreshTokenDocumentFields> | undefined) ??
  mongoose.model<RefreshTokenDocumentFields>('RefreshToken', refreshTokenSchema);

export const PasswordResetTokenModel: Model<PasswordResetTokenDocumentFields> =
  (mongoose.models['PasswordResetToken'] as Model<PasswordResetTokenDocumentFields> | undefined) ??
  mongoose.model<PasswordResetTokenDocumentFields>('PasswordResetToken', passwordResetTokenSchema);
