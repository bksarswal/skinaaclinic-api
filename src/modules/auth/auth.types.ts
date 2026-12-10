import type { Types } from 'mongoose';
import type { AuditRequestContext, DoctorProfile, StaffRole, StaffShift } from '../staff/staff.types.js';

export type PermissionResource = 'staff' | 'leaves' | 'audit';

export type StaffAction =
  | 'create'
  | 'read'
  | 'update'
  | 'delete'
  | 'change_role'
  | 'manage_shifts'
  | 'reset_password';
export type LeaveAction = 'create' | 'read' | 'cancel';
export type AuditActionPermission = 'read';
export type PermissionAction = StaffAction | LeaveAction | AuditActionPermission;

export type RolePermissionMatrix = Record<
  StaffRole,
  {
    staff: readonly StaffAction[];
    leaves: readonly LeaveAction[];
    audit: readonly AuditActionPermission[];
  }
>;

export interface AccessTokenPayload {
  sub: string;
  role: StaffRole;
  type: 'access';
  iat?: number;
  exp?: number;
}

export interface RefreshTokenPayload {
  sub: string;
  familyId: string;
  jti: string;
  type: 'refresh';
  iat?: number;
  exp?: number;
}

export interface AuthenticatedStaff {
  id: string;
  fullName: string;
  email: string;
  role: StaffRole;
  mustChangePassword: boolean;
}

export interface AuthUserProfile {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  role: StaffRole;
  mustChangePassword: boolean;
  doctorProfile: DoctorProfile | null;
  shifts: StaffShift[];
  lastLoginAt: Date | null;
  permissions: RolePermissionMatrix[StaffRole];
}

export interface AuthSessionResult {
  accessToken: string;
  refreshToken: string;
  accessMaxAgeMs: number;
  refreshMaxAgeMs: number;
  user: AuthUserProfile;
}

export interface LoginInput {
  email: string;
  password: string;
  context?: AuditRequestContext;
}

export interface RefreshTokenDocumentFields {
  staffId: Types.ObjectId;
  familyId: string;
  tokenHash: string;
  replacedByTokenHash: string | null;
  revokedAt: Date | null;
  revokedReason: string | null;
  expiresAt: Date;
  ip: string | null;
  userAgent: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PasswordResetTokenDocumentFields {
  staffId: Types.ObjectId;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
