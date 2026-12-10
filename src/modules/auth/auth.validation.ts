import { z } from 'zod';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  STAFF_ROLES,
} from '../staff/staff.types.js';

export const loginBodySchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z
    .string()
    .min(1, 'Password is required')
    .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`),
});

export const forgotPasswordBodySchema = z.object({
  email: z.string().trim().email('Valid email is required'),
});

export const resetPasswordBodySchema = z.object({
  token: z.string().trim().min(1, 'Reset token is required'),
  newPassword: z
    .string()
    .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
    .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`),
});

export const changePasswordBodySchema = z.object({
  currentPassword: z
    .string()
    .min(1, 'Current password is required')
    .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`),
  newPassword: z
    .string()
    .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
    .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`),
});

export const doctorProfileSchema = z.object({
  specialization: z.string(),
  qualification: z.string().optional(),
  registrationNumber: z.string().optional(),
  slotDurationMinutes: z.number().int(),
  consultationFeePaise: z.number().int().nonnegative().optional(),
});

export const staffShiftSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  startTime: z.string(),
  endTime: z.string(),
});

export const authPermissionsSchema = z.object({
  staff: z.array(
    z.enum(['create', 'read', 'update', 'delete', 'change_role', 'manage_shifts', 'reset_password']),
  ),
  leaves: z.array(z.enum(['create', 'read', 'cancel'])),
  audit: z.array(z.enum(['read'])),
});

export const authUserSchema = z.object({
  id: z.string(),
  fullName: z.string(),
  email: z.string().email(),
  phone: z.string(),
  role: z.enum(STAFF_ROLES),
  mustChangePassword: z.boolean(),
  doctorProfile: doctorProfileSchema.nullable(),
  shifts: z.array(staffShiftSchema),
  lastLoginAt: z.string().nullable(),
  permissions: authPermissionsSchema,
});

export const authSessionSuccessResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
  data: z.object({
    user: authUserSchema,
  }),
});

export const authMessageSuccessResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
});

export const authErrorResponseSchema = z.object({
  success: z.literal(false),
  message: z.string(),
  code: z.string(),
  errors: z.unknown().optional(),
});

export type LoginBody = z.infer<typeof loginBodySchema>;
export type ForgotPasswordBody = z.infer<typeof forgotPasswordBodySchema>;
export type ResetPasswordBody = z.infer<typeof resetPasswordBodySchema>;
export type ChangePasswordBody = z.infer<typeof changePasswordBodySchema>;
