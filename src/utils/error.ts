import type { Request, Response, NextFunction } from 'express';

export interface ErrorMessage extends Error {
  status?: number;
  code?: string;
  details?: unknown;
}

export interface ErrorResponseBody {
  success: false;
  message: string;
  code: string;
  errors?: unknown;
}

const DEFAULT_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'UNPROCESSABLE_ENTITY',
  429: 'TOO_MANY_REQUESTS',
  500: 'INTERNAL_SERVER_ERROR',
  502: 'BAD_GATEWAY',
  503: 'SERVICE_UNAVAILABLE',
  504: 'GATEWAY_TIMEOUT',
};

const codeFromStatus = (status: number): string =>
  DEFAULT_CODES[status] ?? (status >= 500 ? 'SERVER_ERROR' : 'CLIENT_ERROR');

/**
 * Creates an error instance with optional status code, custom code, and error details.
 */
export const TryError = (
  message: string,
  status: number = 500,
  code?: string,
  details?: unknown,
) => {
  const err: ErrorMessage = new Error(message);
  err.status = status;
  if (code !== undefined) err.code = code;
  if (details !== undefined) err.details = details;
  return err;
};

/**
 * Sends a structured error response, masking generic 500 messages in production to prevent leaking internals.
 */
export const CatchError = (
  err: unknown,
  res: Response,
  prodMessage: string = 'Internal Server Error',
) => {
  const isProduction = process.env['NODE_ENV'] === 'production';
  if (err instanceof Error) {
    const { status: rawStatus, code, details } = err as ErrorMessage;
    const status = rawStatus ?? 500;
    const body: ErrorResponseBody = {
      success: false,
      message: isProduction && status === 500 ? prodMessage : err.message,
      code: code ?? codeFromStatus(status),
      ...(details !== undefined ? { errors: details } : {}),
    };
    return res.status(status).json(body);
  }
  const body: ErrorResponseBody = {
    success: false,
    message: prodMessage,
    code: codeFromStatus(500),
  };
  return res.status(500).json(body);
};

/**
 * Centralized error-handling middleware.
 * Formats errors using CatchError.
 */
export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
) {
  return CatchError(err, res);
}

/**
 * 404 handler for routes that do not match any defined endpoint.
 */
export function notFoundHandler(req: Request, res: Response) {
  return CatchError(
    TryError(`Route ${req.method} ${req.originalUrl} not found`, 404),
    res,
  );
}
