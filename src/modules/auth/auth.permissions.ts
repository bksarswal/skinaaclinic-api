import type { StaffRole } from '../staff/staff.types.js';
import type {
  PermissionAction,
  PermissionResource,
  RolePermissionMatrix,
} from './auth.types.js';

/**
 * Sprint 1 RBAC permission matrix (staff, leaves, audit only).
 * Later sprints extend this matrix with their own resources.
 */
export const ROLE_PERMISSIONS: RolePermissionMatrix = {
  OWNER: {
    staff: ['create', 'read', 'update', 'delete', 'change_role', 'manage_shifts', 'reset_password'],
    leaves: ['create', 'read', 'cancel'],
    audit: ['read'],
  },
  ADMIN: {
    staff: ['create', 'read', 'update', 'delete', 'change_role', 'manage_shifts', 'reset_password'],
    leaves: ['create', 'read', 'cancel'],
    audit: ['read'],
  },
  RECEPTIONIST: {
    staff: ['read'],
    leaves: [],
    audit: [],
  },
  DOCTOR: {
    staff: ['read'],
    leaves: ['read'],
    audit: [],
  },
  TELECALLER: {
    staff: ['read'],
    leaves: [],
    audit: [],
  },
  ACCOUNTANT: {
    staff: [],
    leaves: [],
    audit: [],
  },
};

/**
 * Checks whether a live staff role is permitted to perform an action on a resource.
 */
export function hasPermission(
  role: StaffRole,
  resource: PermissionResource,
  action: PermissionAction,
): boolean {
  const allowedActions: readonly string[] = ROLE_PERMISSIONS[role][resource];
  return allowedActions.includes(action);
}

/**
 * Returns the effective permission map for a given role.
 */
export function getPermissionsForRole(role: StaffRole): RolePermissionMatrix[StaffRole] {
  return ROLE_PERMISSIONS[role];
}
