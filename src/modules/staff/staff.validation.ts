import { z } from 'zod';
import {
  istDateStringSchema,
  timeStringSchema,
  timeToMinutes,
} from '../../utils/date.js';
import {
  paginationMetaSchema,
  paginationQuerySchema,
} from '../../utils/pagination.js';
import { indianPhoneSchema } from '../../utils/phone.js';
import { objectIdSchema } from '../../utils/validate.js';
import {
  LEAVE_STATUSES,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  STAFF_ROLES,
} from './staff.types.js';

export const staffIdParamsSchema = z.object({
  id: objectIdSchema,
});

export const staffLeaveParamsSchema = z.object({
  id: objectIdSchema,
  leaveId: objectIdSchema,
});

export const doctorProfileInputSchema = z
  .object({
    specialization: z.string().trim().min(1, 'Specialization is required').max(120),
    qualification: z.string().trim().min(1).max(120).optional(),
    registrationNumber: z.string().trim().min(1).max(120).optional(),
    slotDurationMinutes: z.number().int().min(5).max(120),
    consultationFeePaise: z.number().int().nonnegative().optional(),
  })
  .strict();

export const staffShiftInputSchema = z
  .object({
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: timeStringSchema,
    endTime: timeStringSchema,
  })
  .strict()
  .refine((shift) => timeToMinutes(shift.endTime) > timeToMinutes(shift.startTime), {
    message: 'Shift endTime must be after startTime',
    path: ['endTime'],
  });

function hasOverlappingShifts(
  shifts: Array<{ dayOfWeek: number; startTime: string; endTime: string }>,
): boolean {
  const byDay = new Map<number, Array<{ start: number; end: number }>>();
  for (const shift of shifts) {
    const list = byDay.get(shift.dayOfWeek) ?? [];
    list.push({
      start: timeToMinutes(shift.startTime),
      end: timeToMinutes(shift.endTime),
    });
    byDay.set(shift.dayOfWeek, list);
  }
  for (const list of byDay.values()) {
    list.sort((a, b) => a.start - b.start);
    for (let i = 1; i < list.length; i += 1) {
      if (list[i - 1]!.end > list[i]!.start) {
        return true;
      }
    }
  }
  return false;
}

export const createStaffBodySchema = z
  .object({
    fullName: z.string().trim().min(1, 'Full name is required').max(120),
    email: z.string().trim().email('Valid email is required'),
    phone: indianPhoneSchema,
    temporaryPassword: z
      .string()
      .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
      .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`),
    role: z.enum(STAFF_ROLES),
    doctorProfile: doctorProfileInputSchema.nullable().optional(),
    shifts: z.array(staffShiftInputSchema).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.role === 'DOCTOR' && !data.doctorProfile) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['doctorProfile'],
        message: 'doctorProfile is required for DOCTOR role',
      });
    }
    if (
      (data.role === 'RECEPTIONIST' || data.role === 'TELECALLER' || data.role === 'ACCOUNTANT') &&
      data.doctorProfile
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['doctorProfile'],
        message: 'doctorProfile is only allowed for DOCTOR, ADMIN, or OWNER roles',
      });
    }
    if (data.shifts && hasOverlappingShifts(data.shifts)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['shifts'],
        message: 'Shifts cannot overlap within the same day',
      });
    }
  });

export const updateStaffBodySchema = z
  .object({
    fullName: z.string().trim().min(1).max(120).optional(),
    email: z.string().trim().email().optional(),
    phone: indianPhoneSchema.optional(),
    role: z.enum(STAFF_ROLES).optional(),
    isActive: z.boolean().optional(),
    doctorProfile: doctorProfileInputSchema.nullable().optional(),
    shifts: z.array(staffShiftInputSchema).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (Object.keys(data).length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'At least one field must be provided for update',
      });
    }
    if (data.shifts && hasOverlappingShifts(data.shifts)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['shifts'],
        message: 'Shifts cannot overlap within the same day',
      });
    }
  });

export const updateShiftsBodySchema = z
  .object({
    shifts: z
      .array(staffShiftInputSchema)
      .refine((shifts) => !hasOverlappingShifts(shifts), {
        message: 'Shifts cannot overlap within the same day',
      }),
  })
  .strict();

export const adminResetPasswordBodySchema = z
  .object({
    newTemporaryPassword: z
      .string()
      .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
      .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`),
  })
  .strict();

export const createLeaveBodySchema = z
  .object({
    startDate: istDateStringSchema,
    endDate: istDateStringSchema,
    startTime: timeStringSchema.nullable().optional(),
    endTime: timeStringSchema.nullable().optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.endDate < data.startDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endDate'],
        message: 'endDate cannot be before startDate',
      });
    }

    const hasStart = data.startTime !== undefined && data.startTime !== null;
    const hasEnd = data.endTime !== undefined && data.endTime !== null;
    if (hasStart !== hasEnd) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [hasStart ? 'endTime' : 'startTime'],
        message: 'Both startTime and endTime are required for partial-day leave',
      });
    }
    else if (
      hasStart &&
      hasEnd &&
      data.startDate === data.endDate &&
      timeToMinutes(data.endTime!) <= timeToMinutes(data.startTime!)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endTime'],
        message: 'endTime must be after startTime',
      });
    }
  });

export const listStaffQuerySchema = paginationQuerySchema.extend({
  role: z.enum(STAFF_ROLES).optional(),
  isActive: z.enum(['true', 'false']).optional(),
  isDoctor: z.enum(['true', 'false']).optional(),
  search: z.string().trim().optional(),
});

export const listLeavesQuerySchema = paginationQuerySchema
  .extend({
    status: z.enum(LEAVE_STATUSES).optional(),
    from: istDateStringSchema.optional(),
    to: istDateStringSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.from && data.to && data.to < data.from) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['to'],
        message: 'to date cannot be before from date',
      });
    }
  });

export const staffShiftViewSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  startTime: z.string(),
  endTime: z.string(),
});

export const staffFullViewSchema = z.object({
  id: z.string(),
  fullName: z.string(),
  email: z.string().email(),
  phone: z.string(),
  mustChangePassword: z.boolean(),
  role: z.enum(STAFF_ROLES),
  isActive: z.boolean(),
  lastLoginAt: z.string().nullable(),
  sessionsValidAfter: z.string(),
  doctorProfile: doctorProfileInputSchema.nullable(),
  shifts: z.array(staffShiftViewSchema),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const doctorLimitedViewSchema = z.object({
  id: z.string(),
  fullName: z.string(),
  specialization: z.string(),
  shifts: z.array(staffShiftViewSchema),
});

export const staffLeaveViewSchema = z.object({
  id: z.string(),
  staffId: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  reason: z.string().optional(),
  status: z.enum(LEAVE_STATUSES),
  createdBy: z.string(),
  cancelledBy: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const staffSingleSuccessResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
  data: z.object({
    staff: z.union([staffFullViewSchema, doctorLimitedViewSchema]),
  }),
});

export const staffListSuccessResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
  data: z.object({
    items: z.array(z.union([staffFullViewSchema, doctorLimitedViewSchema])),
    meta: paginationMetaSchema,
  }),
});

export const staffMessageSuccessResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
});

export const staffLeaveSingleSuccessResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
  data: z.object({
    leave: staffLeaveViewSchema,
  }),
});

export const staffLeaveListSuccessResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
  data: z.object({
    items: z.array(staffLeaveViewSchema),
    meta: paginationMetaSchema,
  }),
});

export const staffErrorResponseSchema = z.object({
  success: z.literal(false),
  message: z.string(),
  code: z.string(),
  errors: z.unknown().optional(),
});

export type StaffIdParams = z.infer<typeof staffIdParamsSchema>;
export type StaffLeaveParams = z.infer<typeof staffLeaveParamsSchema>;
export type CreateStaffBody = z.infer<typeof createStaffBodySchema>;
export type UpdateStaffBody = z.infer<typeof updateStaffBodySchema>;
export type UpdateShiftsBody = z.infer<typeof updateShiftsBodySchema>;
export type AdminResetPasswordBody = z.infer<typeof adminResetPasswordBodySchema>;
export type CreateLeaveBody = z.infer<typeof createLeaveBodySchema>;
export type ListStaffQuery = z.infer<typeof listStaffQuerySchema>;
export type ListLeavesQuery = z.infer<typeof listLeavesQuerySchema>;
