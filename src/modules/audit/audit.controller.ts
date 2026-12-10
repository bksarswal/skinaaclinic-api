import type { Request, Response } from 'express';
import { CatchError } from '../../utils/error.js';
import { sendSuccess } from '../../utils/response.js';
import { getValidated } from '../../utils/validate.js';
import * as AuditService from './audit.service.js';
import type { ListAuditLogsQuery } from './audit.validation.js';

/**
 * Lists append-only audit logs with optional filters and pagination.
 */
export const listAuditLogs = async (_req: Request, res: Response): Promise<Response | void> => {
  try {
    const { query } = getValidated<unknown, ListAuditLogsQuery>(res);
    const data = await AuditService.list({
      actorId: query.actorId,
      action: query.action,
      resource: query.resource,
      status: query.status,
      from: query.from,
      to: query.to,
      page: query.page,
      limit: query.limit,
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Audit logs retrieved successfully',
      data,
    });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};
