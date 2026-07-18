import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import { authLimiter } from '../../middleware/rateLimit.js';
import { created, ok } from '../../lib/response.js';
import { getUser, login, register } from './auth.service.js';
import {
  REFRESH_COOKIE,
  clearRefreshCookie,
  issueRefreshToken,
  revokeRefreshToken,
  rotateRefreshToken,
  setRefreshCookie,
  signAccessToken,
} from './tokens.js';

const router = Router();

const registerSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z
    .string()
    .min(10, 'Use at least 10 characters')
    .max(200, 'That password is too long')
    .refine((p) => /[a-zA-Z]/.test(p) && /[0-9]/.test(p), 'Include at least one letter and one number'),
  displayName: z.string().trim().min(2, 'Name is too short').max(40, 'Name is too long'),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1, 'Enter your password'),
});

router.post('/register', authLimiter, validate(registerSchema), async (req, res, next) => {
  try {
    const user = await register(req.body);
    const refresh = await issueRefreshToken(user.id);
    setRefreshCookie(res, refresh.token, refresh.expiresAt);
    return created(res, { user, accessToken: signAccessToken(user) });
  } catch (err) {
    return next(err);
  }
});

router.post('/login', authLimiter, validate(loginSchema), async (req, res, next) => {
  try {
    const user = await login(req.body);
    const refresh = await issueRefreshToken(user.id);
    setRefreshCookie(res, refresh.token, refresh.expiresAt);
    return ok(res, { user, accessToken: signAccessToken(user) });
  } catch (err) {
    return next(err);
  }
});

/** Trades the refresh cookie for a new access token, rotating the cookie. */
router.post('/refresh', async (req, res, next) => {
  try {
    const { user, refresh } = await rotateRefreshToken(req.cookies?.[REFRESH_COOKIE]);
    setRefreshCookie(res, refresh.token, refresh.expiresAt);
    return ok(res, { user: { id: user.id, email: user.email, displayName: user.displayName }, accessToken: signAccessToken(user) });
  } catch (err) {
    clearRefreshCookie(res);
    return next(err);
  }
});

router.post('/logout', async (req, res, next) => {
  try {
    await revokeRefreshToken(req.cookies?.[REFRESH_COOKIE]);
    clearRefreshCookie(res);
    return ok(res, { loggedOut: true });
  } catch (err) {
    return next(err);
  }
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    return ok(res, await getUser(req.user.id));
  } catch (err) {
    return next(err);
  }
});

export default router;
