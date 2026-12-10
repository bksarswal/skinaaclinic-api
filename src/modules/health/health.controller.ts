import type { Request, Response } from 'express';
import { sendSuccess } from '../../utils/response.js';
import { CatchError } from '../../utils/error.js';
import * as HealthService from './health.service.js';

/**
 * Health check controller.
 * Returns 200 with service metadata when healthy, or 503 if database is disconnected.
 */
export const getHealth = async (_req: Request, res: Response): Promise<Response | void> => {
  try {
    const data = HealthService.getHealth();
    return sendSuccess(res, { statusCode: 200, message: 'Service is healthy', data });
  }
  catch (err: unknown)
  {
    return CatchError(err, res);
  }
};
