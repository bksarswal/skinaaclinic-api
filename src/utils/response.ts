import type { Response } from 'express';

export interface SuccessResponseOptions<T = unknown> {
  statusCode?: number;
  message: string;
  data?: T;
}

export interface SuccessResponseBody<T = unknown> {
  success: true;
  message: string;
  data?: T;
}

/**
 * Sends a standardized success response.
 */
export function sendSuccess<T>(
  res: Response,
  { statusCode = 200, message, data }: SuccessResponseOptions<T>,
): Response {
  const body: SuccessResponseBody<T> = {
    success: true,
    message,
    ...(data !== undefined ? { data } : {}),
  };
  return res.status(statusCode).json(body);
}
