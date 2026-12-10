import mongoose, { Schema, type Model } from 'mongoose';
import {
  STAFF_ROLES,
  type DoctorProfile,
  type StaffDocumentFields,
  type StaffShift,
} from './staff.types.js';

const doctorProfileSchema = new Schema<DoctorProfile>(
  {
    specialization: {
      type: String,
      required: true,
      trim: true,
    },
    qualification: {
      type: String,
      trim: true,
      default: undefined,
    },
    registrationNumber: {
      type: String,
      trim: true,
      default: undefined,
    },
    slotDurationMinutes: {
      type: Number,
      required: true,
      min: 5,
      max: 120,
    },
    consultationFeePaise: {
      type: Number,
      min: 0,
      default: undefined,
    },
  },
  { _id: false },
);

const shiftSchema = new Schema<StaffShift>(
  {
    dayOfWeek: {
      type: Number,
      required: true,
      min: 0,
      max: 6,
    },
    startTime: {
      type: String,
      required: true,
      trim: true,
    },
    endTime: {
      type: String,
      required: true,
      trim: true,
    },
  },
  { _id: false },
);

const staffSchema = new Schema<StaffDocumentFields>(
  {
    fullName: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    phone: {
      type: String,
      required: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    mustChangePassword: {
      type: Boolean,
      required: true,
      default: true,
    },
    role: {
      type: String,
      enum: STAFF_ROLES,
      required: true,
    },
    isActive: {
      type: Boolean,
      required: true,
      default: true,
    },
    failedLoginAttempts: {
      type: Number,
      required: true,
      default: 0,
      select: false,
    },
    lockUntil: {
      type: Date,
      default: null,
      select: false,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
    sessionsValidAfter: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
    doctorProfile: {
      type: doctorProfileSchema,
      default: null,
    },
    shifts: {
      type: [shiftSchema],
      default: [],
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'Staff',
      default: null,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    concurrencyVersion: {
      type: Number,
      default: 0,
      select: false,
    },
  },
  {
    collection: 'staff',
    timestamps: true,
    versionKey: false,
  },
);

// Partial unique indexes allow email and phone reuse once a staff record is soft-deleted.
staffSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);
staffSchema.index(
  { phone: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
);
staffSchema.index({ role: 1, isActive: 1, deletedAt: 1 });
staffSchema.index({ deletedAt: 1, isActive: 1, doctorProfile: 1 });

export const StaffModel: Model<StaffDocumentFields> =
  (mongoose.models['Staff'] as Model<StaffDocumentFields> | undefined) ??
  mongoose.model<StaffDocumentFields>('Staff', staffSchema);
