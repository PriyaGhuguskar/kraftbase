import bcrypt from 'bcryptjs';
import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { conflict, unauthorized } from '../../lib/errors.js';
import { QUOTE_ASSET } from '../../market/symbols.js';

const ROUNDS = 12;

export async function register({ email, password, displayName }) {
  const normalized = email.trim().toLowerCase();

  const existing = await prisma.user.findUnique({ where: { email: normalized } });
  if (existing) throw conflict('That email is already registered');

  const passwordHash = await bcrypt.hash(password, ROUNDS);

  // New accounts get their starting balance in the same transaction as the
  // user row — an account with no wallet would be a broken half-state.
  const user = await prisma.user.create({
    data: {
      email: normalized,
      displayName: displayName.trim(),
      passwordHash,
      balances: {
        create: { asset: QUOTE_ASSET, free: String(env.SIGNUP_BONUS_USDT), locked: 0 },
      },
    },
  });

  return publicUser(user);
}

export async function login({ email, password }) {
  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });

  // Hash even when the user doesn't exist, so response time doesn't reveal
  // which emails are registered.
  const hash = user?.passwordHash ?? '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidin';
  const valid = await bcrypt.compare(password, hash);

  if (!user || !valid) throw unauthorized('Incorrect email or password');

  return publicUser(user);
}

export async function getUser(id) {
  const user = await prisma.user.findUnique({ where: { id } });
  return user ? publicUser(user) : null;
}

export const publicUser = (u) => ({
  id: u.id,
  email: u.email,
  displayName: u.displayName,
  createdAt: u.createdAt,
});
