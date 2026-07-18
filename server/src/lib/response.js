/**
 * Every endpoint answers with the same envelope so the client only ever needs
 * one unwrapping path:
 *   { success, data, error, meta }
 */
export function ok(res, data, meta) {
  const body = { success: true, data, error: null };
  if (meta) body.meta = meta;
  return res.json(body);
}

export function created(res, data) {
  return res.status(201).json({ success: true, data, error: null });
}

export function fail(res, status, code, message, details) {
  const error = { code, message };
  if (details) error.details = details;
  return res.status(status).json({ success: false, data: null, error });
}

export function paginated(res, items, { total, page, limit }) {
  return res.json({
    success: true,
    data: items,
    error: null,
    meta: { total, page, limit, pages: Math.ceil(total / limit) || 1 },
  });
}
