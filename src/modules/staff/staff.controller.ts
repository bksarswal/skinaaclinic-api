import type { Request, Response } from 'express';
import { CatchError } from '../../utils/error.js';
import { sendSuccess } from '../../utils/response.js';
import { getValidated } from '../../utils/validate.js';
import { getAuthStaff } from '../auth/auth.middleware.js';
import * as StaffService from './staff.service.js';
import type { StaffActor } from './staff.types.js';
import type {
  AdminResetPasswordBody,
  CreateLeaveBody,
  CreateStaffBody,
  ListLeavesQuery,
  ListStaffQuery,
  StaffIdParams,
  StaffLeaveParams,
  UpdateShiftsBody,
  UpdateStaffBody,
} from './staff.validation.js';

function getActor(req: Request, res: Response): StaffActor {
  const auth = getAuthStaff(res);
  return {
    id: auth.id,
    role: auth.role,
    ip: req.ip ?? null,
    userAgent: req.get('user-agent') ?? null,
  };
}

/**
 * Creates a new staff member with an admin-provided temporary password.
 */
export const createStaff = async (req: Request, res: Response): Promise<Response | void> => {
  try {
    const { body } = getValidated<CreateStaffBody>(res);
    const staff = await StaffService.create(body, getActor(req, res));
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Staff member created successfully',
      data: { staff },
    });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};

/**
 * Lists staff with role-based filtering and field projection.
 */
export const listStaff = async (_req: Request, res: Response): Promise<Response | void> => {
  try {
    const auth = getAuthStaff(res);
    const { query } = getValidated<unknown, ListStaffQuery>(res);
    const data = await StaffService.list(
      {
        role: query.role,
        isActive: query.isActive !== undefined ? query.isActive === 'true' : undefined,
        isDoctor: query.isDoctor !== undefined ? query.isDoctor === 'true' : undefined,
        search: query.search,
        page: query.page,
        limit: query.limit,
      },
      auth.role,
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Staff list retrieved successfully',
      data,
    });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};

/**
 * Retrieves a single staff member with role-based field projection.
 */
export const getStaffById = async (_req: Request, res: Response): Promise<Response | void> => {
  try {
    const auth = getAuthStaff(res);
    const { params } = getValidated<unknown, unknown, StaffIdParams>(res);
    const staff = await StaffService.getById(params.id, auth.role);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Staff member retrieved successfully',
      data: { staff },
    });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};

/**
 * Updates a staff member's profile, role, active state, or shifts.
 */
export const updateStaff = async (req: Request, res: Response): Promise<Response | void> => {
  try {
    const { body, params } = getValidated<UpdateStaffBody, unknown, StaffIdParams>(res);
    const staff = await StaffService.update(params.id, body, getActor(req, res));
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Staff member updated successfully',
      data: { staff },
    });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};

/**
 * Soft-deletes a staff member and revokes active sessions.
 */
export const deleteStaff = async (req: Request, res: Response): Promise<Response | void> => {
  try {
    const { params } = getValidated<unknown, unknown, StaffIdParams>(res);
    await StaffService.softDelete(params.id, getActor(req, res));
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Staff member deleted successfully',
    });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};

/**
 * Replaces a staff member's weekly shifts.
 */
export const updateShifts = async (req: Request, res: Response): Promise<Response | void> => {
  try {
    const { body, params } = getValidated<UpdateShiftsBody, unknown, StaffIdParams>(res);
    const staff = await StaffService.updateShifts(params.id, body.shifts, getActor(req, res));
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Staff shifts updated successfully',
      data: { staff },
    });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};

/**
 * Resets a staff member's password to a temporary password and requires password change.
 */
export const adminResetPassword = async (req: Request, res: Response): Promise<Response | void> => {
  try {
    const { body, params } = getValidated<AdminResetPasswordBody, unknown, StaffIdParams>(res);
    const staff = await StaffService.adminResetPassword(
      params.id,
      body.newTemporaryPassword,
      getActor(req, res),
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Staff password reset successfully',
      data: { staff },
    });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};

/**
 * Creates an immediately approved leave for a staff member using IST date strings.
 */
export const createLeave = async (req: Request, res: Response): Promise<Response | void> => {
  try {
    const { body, params } = getValidated<CreateLeaveBody, unknown, StaffIdParams>(res);
    const leave = await StaffService.createLeave(
      {
        staffId: params.id,
        startDate: body.startDate,
        endDate: body.endDate,
        startTime: body.startTime,
        endTime: body.endTime,
        reason: body.reason,
      },
      getActor(req, res),
    );
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Leave created successfully',
      data: { leave },
    });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};

/**
 * Lists leaves for a staff member (DOCTOR can view own leaves only).
 */
export const listLeaves = async (req: Request, res: Response): Promise<Response | void> => {
  try {
    const { query, params } = getValidated<unknown, ListLeavesQuery, StaffIdParams>(res);
    const data = await StaffService.listLeaves(
      {
        staffId: params.id,
        status: query.status,
        from: query.from,
        to: query.to,
        page: query.page,
        limit: query.limit,
      },
      getActor(req, res),
    );
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Leaves retrieved successfully',
      data,
    });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};

/**
 * Cancels an existing approved leave for a staff member.
 */
export const cancelLeave = async (req: Request, res: Response): Promise<Response | void> => {
  try {
    const { params } = getValidated<unknown, unknown, StaffLeaveParams>(res);
    const leave = await StaffService.cancelLeave(params.leaveId, getActor(req, res));
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Leave cancelled successfully',
      data: { leave },
    });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};
