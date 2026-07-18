import rateLimit from 'express-rate-limit';
import { isTest } from '../config/env.js';
import { fail } from '../lib/response.js';

const handler = (_req, res) =>
  fail(res, 429, 'RATE_LIMITED', 'Too many requests — slow down for a moment');

const base = {
  standardHeaders: true,
  legacyHeaders: false,
  handler,
  skip: () => isTest, // limits would make the integration tests flaky
};

export const apiLimiter = rateLimit({ ...base, windowMs: 60_000, max: 300 });

/** Auth is the brute-force surface, so it's much tighter and keyed by IP+email. */
export const authLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60_000,
  max: 10,
  keyGenerator: (req) => `${req.ip}:${String(req.body?.email ?? '').toLowerCase()}`,
});

/** Stop someone hammering the engine with thousands of orders a second. */
export const orderLimiter = rateLimit({ ...base, windowMs: 60_000, max: 60 });
