import { badRequest } from '../lib/errors.js';

/**
 * Validate req[source] against a zod schema and replace it with the parsed
 * result, so handlers only ever see coerced, trusted values.
 */
export const validate = (schema, source = 'body') => (req, _res, next) => {
  const result = schema.safeParse(req[source]);
  if (!result.success) {
    const details = result.error.issues.map((i) => ({
      field: i.path.join('.') || source,
      message: i.message,
    }));
    return next(badRequest('Check the highlighted fields', details));
  }
  // req.query is a getter in Express 5; assigning to a local is safer.
  if (source === 'query') req.validatedQuery = result.data;
  else req[source] = result.data;
  return next();
};
