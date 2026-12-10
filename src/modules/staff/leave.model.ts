import mongoose, { Schema, type Model } from 'mongoose';
import {
  LEAVE_STATUSES,
  type StaffLeaveDocumentFields,
} from './staff.types.js';

const staffLeaveSchema = new Schema<StaffLeaveDocumentFields>(
  {
    staffId: {
      type: Schema.Types.ObjectId,
      ref: 'Staff',
      required: true,
    },
    startDate: {
      type: String,
      required: true,
      trim: true,
    },
    endDate: {
      type: String,
      required: true,
      trim: true,
    },
    startTime: {
      type: String,
      trim: true,
      default: null,
    },
    endTime: {
      type: String,
      trim: true,
      default: null,
    },
    reason: {
      type: String,
      trim: true,
      default: undefined,
    },
    status: {
      type: String,
      enum: LEAVE_STATUSES,
      required: true,
      default: 'APPROVED',
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'Staff',
      required: true,
    },
    cancelledBy: {
      type: Schema.Types.ObjectId,
      ref: 'Staff',
      default: null,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
  },
  {
    collection: 'staff_leaves',
    timestamps: true,
    versionKey: false,
  },
);

staffLeaveSchema.index({ staffId: 1, status: 1, startDate: 1, endDate: 1 });
staffLeaveSchema.index({ status: 1, startDate: 1, endDate: 1 });

export const StaffLeaveModel: Model<StaffLeaveDocumentFields> =
  (mongoose.models['StaffLeave'] as Model<StaffLeaveDocumentFields> | undefined) ??
  mongoose.model<StaffLeaveDocumentFields>('StaffLeave', staffLeaveSchema);
