import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { ACCESS_TOKEN_TTL, REFRESH_TOKEN_TTL_DAYS, env, isProd } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { unauthorized } from '../../lib/errors.js';

export const REFRESH_COOKIE = 'bs_refresh';

export function signAccessToken(user) {
  return jwt.sign({ sub: user.id, email: user.email }, env.JWT_ACCESS_SECRET, {
    expiresIn: ACCESS_TOKEN_TTL,
  });
}

export function verifyAccessToken(token) {
  try {
    return jwt.verify(token, env.JWT_ACCESS_SECRET);
  } catch {
    throw unauthorized('Session expired');
  }
}

/**
 * Refresh tokens are random opaque strings, not JWTs — we need to be able to
 * revoke them, and a stateless JWT can't be revoked. Only the SHA-256 of the
 * token is stored, so a database leak doesn't hand over live sessions.
 */
export async function issueRefreshToken(userId) {
  const token = crypto.randomBytes(48).toString('base64url');
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 86_400_000);

  await prisma.refreshToken.create({
    data: { userId, tokenHash: hash(token), expiresAt },
  });
  return { token, expiresAt };
}

/**
 * Rotate on every use: the presented token is revoked and a fresh one issued.
 * If a stolen token is replayed after the real user has already rotated it,
 * the lookup misses and the session is rejected.
 */
export async function rotateRefreshToken(token) {
  if (!token) throw unauthorized('No session');

  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: hash(token) } });
  if (!row || row.revokedAt || row.expiresAt < new Date()) {
    throw unauthorized('Session expired, please sign in again');
  }

  const [, user] = await prisma.$transaction([
    prisma.refreshToken.update({ where: { id: row.id }, data: { revokedAt: new Date() } }),
    prisma.user.findUniqueOrThrow({ where: { id: row.userId } }),
  ]);

  const next = await issueRefreshToken(user.id);
  return { user, refresh: next };
}

export async function revokeRefreshToken(token) {
  if (!token) return;
  await prisma.refreshToken
    .updateMany({ where: { tokenHash: hash(token), revokedAt: null }, data: { revokedAt: new Date() } })
    .catch(() => {});
}

export function setRefreshCookie(res, token, expiresAt) {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true, // JS can't read it, so XSS can't exfiltrate the session
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax', // 'none' because api and web are on different hosts in prod
    expires: expiresAt,
    path: '/api/auth',
  });
}

export function clearRefreshCookie(res) {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    path: '/api/auth',
  });
}

const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
