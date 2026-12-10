import type { Types } from 'mongoose';
import type { PaginationMeta } from '../../utils/pagination.js';

export const STAFF_ROLES = [
  'OWNER',
  'ADMIN',
  'RECEPTIONIST',
  'DOCTOR',
  'TELECALLER',
  'ACCOUNTANT',
] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const LEAVE_STATUSES = ['APPROVED', 'CANCELLED'] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;
export const MAX_FAILED_LOGIN_ATTEMPTS = 5;
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

export interface DoctorProfile {
  specialization: string;
  qualification?: string;
  registrationNumber?: string;
  slotDurationMinutes: number;
  consultationFeePaise?: number;
}

export interface StaffShift {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}

export interface StaffDocumentFields {
  fullName: string;
  email: string;
  phone: string;
  passwordHash: string;
  mustChangePassword: boolean;
  role: StaffRole;
  isActive: boolean;
  failedLoginAttempts: number;
  lockUntil: Date | null;
  lastLoginAt: Date | null;
  sessionsValidAfter: Date;
  doctorProfile: DoctorProfile | null;
  shifts: StaffShift[];
  createdBy: Types.ObjectId | null;
  deletedAt: Date | null;
  concurrencyVersion?: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface StaffLeaveDocumentFields {
  staffId: Types.ObjectId;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  reason?: string;
  status: LeaveStatus;
  createdBy: Types.ObjectId;
  cancelledBy: Types.ObjectId | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface StaffActor {
  id: string;
  role: StaffRole;
  ip?: string | null;
  userAgent?: string | null;
}

export interface AuditRequestContext {
  ip?: string | null;
  userAgent?: string | null;
}

export interface CreateStaffInput {
  fullName: string;
  email: string;
  phone: string;
  temporaryPassword: string;
  role: StaffRole;
  doctorProfile?: DoctorProfile | null;
  shifts?: StaffShift[];
}

export interface UpdateStaffInput {
  fullName?: string;
  email?: string;
  phone?: string;
  role?: StaffRole;
  isActive?: boolean;
  doctorProfile?: DoctorProfile | null;
  shifts?: StaffShift[];
}

export interface ListStaffFilters {
  role?: StaffRole;
  isActive?: boolean;
  isDoctor?: boolean;
  search?: string;
  page?: number;
  limit?: number;
}

export interface StaffFullView {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  mustChangePassword: boolean;
  role: StaffRole;
  isActive: boolean;
  lastLoginAt: Date | null;
  sessionsValidAfter: Date;
  doctorProfile: DoctorProfile | null;
  shifts: StaffShift[];
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DoctorLimitedView {
  id: string;
  fullName: string;
  specialization: string;
  shifts: StaffShift[];
}

export type StaffListItem = StaffFullView | DoctorLimitedView;

export interface StaffListResult {
  items: StaffListItem[];
  meta: PaginationMeta;
}

export interface StaffAuthRecord {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  passwordHash: string;
  mustChangePassword: boolean;
  role: StaffRole;
  isActive: boolean;
  failedLoginAttempts: number;
  lockUntil: Date | null;
  lastLoginAt: Date | null;
  sessionsValidAfter: Date;
  doctorProfile: DoctorProfile | null;
  shifts: StaffShift[];
}

export interface CreateLeaveInput {
  staffId: string;
  startDate: string;
  endDate: string;
  startTime?: string | null;
  endTime?: string | null;
  reason?: string;
}

export interface ListLeavesFilters {
  staffId?: string;
  status?: LeaveStatus;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export interface StaffLeaveView {
  id: string;
  staffId: string;
  startDate: string;
  endDate: string;
  startTime: string | null;
  endTime: string | null;
  reason?: string;
  status: LeaveStatus;
  createdBy: string;
  cancelledBy: string | null;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface StaffLeaveListResult {
  items: StaffLeaveView[];
  meta: PaginationMeta;
}
