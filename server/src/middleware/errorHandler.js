import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { fail } from '../lib/response.js';
import { isProd } from '../config/env.js';

export function notFoundHandler(req, res) {
  return fail(res, 404, 'NOT_FOUND', `No route for ${req.method} ${req.path}`);
}

// eslint-disable-next-line no-unused-vars -- Express needs the 4-arg signature
export function errorHandler(err, req, res, _next) {
  if (err instanceof AppError) {
    if (err.status >= 500) logger.error({ err }, 'app error');
    return fail(res, err.status, err.code, err.message, err.details);
  }

  if (err instanceof ZodError) {
    return fail(res, 400, 'BAD_REQUEST', 'Invalid request', err.issues);
  }

  // Prisma unique-constraint violation
  if (err.code === 'P2002') {
    return fail(res, 409, 'CONFLICT', 'That value is already taken');
  }

  logger.error({ err, path: req.path }, 'unhandled error');

  // Never leak internals to the client in production.
  return fail(
    res,
    500,
    'INTERNAL',
    isProd ? 'Something went wrong on our end' : err.message
  );
}
