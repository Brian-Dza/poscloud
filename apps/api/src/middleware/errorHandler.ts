import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { env } from '../config/env.js';
import { AppError } from '../utils/http.js';

interface PgErrorLike {
  code?: string;
  detail?: string;
  constraint?: string;
  cause?: PgErrorLike;
}

export function getPgError(err: unknown): PgErrorLike | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as PgErrorLike;
  if (typeof e.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code)) return e;
  if (e.cause) return getPgError(e.cause);
  return null;
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(env.isProd ? {} : { details: err.details }),
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: err.issues
          .map((i) => `${i.path.join('.') || 'campo'}: ${i.message}`)
          .join('; '),
        ...(env.isProd ? {} : { details: err.issues }),
      },
    });
    return;
  }

  const pgErr = getPgError(err);
  if (pgErr) {
    if (pgErr.code === '23505') {
      res.status(409).json({
        error: {
          code: 'DUPLICATE_RESOURCE',
          message: 'Ya existe un registro con ese identificador único.',
        },
      });
      return;
    }
    if (pgErr.code === '23503') {
      res.status(400).json({
        error: {
          code: 'INVALID_REFERENCE',
          message: 'Referencia inválida a otro recurso.',
        },
      });
      return;
    }
    if (pgErr.code === '22P02') {
      res.status(400).json({
        error: {
          code: 'INVALID_ID',
          message: 'Formato de identificador inválido.',
        },
      });
      return;
    }
  }

  if (!env.isTest) {
    console.error('[API ERROR]', {
      name: err instanceof Error ? err.name : 'UnknownError',
      message: err instanceof Error ? err.message : String(err),
    });
  }

  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Ocurrió un error interno en el servidor.',
    },
  });
}
