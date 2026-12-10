import type { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { CatchError, TryError } from './error.js';

export interface ValidationSchemas<
  TBody extends z.ZodType = z.ZodType,
  TQuery extends z.ZodType = z.ZodType,
  TParams extends z.ZodType = z.ZodType,
> {
  body?: TBody;
  query?: TQuery;
  params?: TParams;
}

export interface ValidatedData<
  TBody = unknown,
  TQuery = unknown,
  TParams = unknown,
> {
  body: TBody;
  query: TQuery;
  params: TParams;
}

export interface ValidationIssueDetail {
  field: string;
  message: string;
}

export const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-fA-F]{24}$/, 'Invalid ID format');

export const idParamsSchema = z.object({
  id: objectIdSchema,
});

function formatZodIssues(
  source: 'body' | 'query' | 'params',
  issues: readonly z.core.$ZodIssue[],
): ValidationIssueDetail[] {
  return issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.join('.') : source,
    message: issue.message,
  }));
}

/**
 * Express 5-safe Zod validation middleware.
 * Stores validated data on res.locals.validated without mutating read-only req.query.
 */
export function validate<
  TBody extends z.ZodType = z.ZodType,
  TQuery extends z.ZodType = z.ZodType,
  TParams extends z.ZodType = z.ZodType,
>(schemas: ValidationSchemas<TBody, TQuery, TParams>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const issues: ValidationIssueDetail[] = [];
    const validated: ValidatedData = {
      body: req.body,
      query: req.query,
      params: req.params,
    };

    if (schemas.params) {
      const result = schemas.params.safeParse(req.params);
      if (!result.success) {
        issues.push(...formatZodIssues('params', result.error.issues));
      }
      else
      {
        validated.params = result.data;
      }
    }

    if (schemas.query) {
      const result = schemas.query.safeParse(req.query);
      if (!result.success) {
        issues.push(...formatZodIssues('query', result.error.issues));
      }
      else
      {
        validated.query = result.data;
      }
    }

    if (schemas.body) {
      const result = schemas.body.safeParse(req.body ?? {});
      if (!result.success) {
        issues.push(...formatZodIssues('body', result.error.issues));
      }
      else
      {
        validated.body = result.data;
        req.body = result.data;
      }
    }

    if (issues.length > 0) {
      CatchError(TryError('Validation failed', 400, 'VALIDATION_ERROR', issues), res);
      return;
    }

    res.locals['validated'] = validated;
    next();
  };
}

/**
 * Retrieves validated request data stored by the validate middleware.
 */
export function getValidated<
  TBody = unknown,
  TQuery = unknown,
  TParams = unknown,
>(res: Response): ValidatedData<TBody, TQuery, TParams> {
  const data = res.locals['validated'] as ValidatedData<TBody, TQuery, TParams> | undefined;
  if (!data) {
    throw TryError('Validated request data is unavailable', 500, 'INTERNAL_SERVER_ERROR');
  }
  return data;
}
