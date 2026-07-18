import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, resetDb, signUp } from './helpers.js';
import { prisma } from '../src/lib/prisma.js';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe('POST /api/auth/register', () => {
  it('creates an account and funds the starting wallet', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'New@Example.com', password: 'correcthorse99', displayName: 'Ada' })
      .expect(201);

    expect(res.body.success).toBe(true);
    expect(res.body.data.accessToken).toBeTruthy();
    // Emails are normalised so Ada can't register twice with different casing.
    expect(res.body.data.user.email).toBe('new@example.com');

    const balance = await prisma.balance.findFirst({
      where: { user: { email: 'new@example.com' }, asset: 'USDT' },
    });
    expect(Number(balance.free)).toBe(100_000);
  });

  it('never returns the password hash', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'quiet@example.com', password: 'correcthorse99', displayName: 'Quiet' })
      .expect(201);

    expect(JSON.stringify(res.body)).not.toContain('$2a$');
    expect(res.body.data.user.passwordHash).toBeUndefined();
  });

  it('sets an httpOnly refresh cookie', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'cookie@example.com', password: 'correcthorse99', displayName: 'Cookie' })
      .expect(201);

    const cookie = res.headers['set-cookie'].join(';');
    expect(cookie).toContain('bs_refresh=');
    expect(cookie).toMatch(/HttpOnly/i);
  });

  it('rejects a weak password with a usable message', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ email: 'weak@example.com', password: 'short', displayName: 'Weak' })
      .expect(400);

    expect(res.body.error.details.some((d) => d.field === 'password')).toBe(true);
  });

  it('rejects a password with no digit', async () => {
    await request(app)
      .post('/api/auth/register')
      .send({ email: 'letters@example.com', password: 'alllettershere', displayName: 'L' })
      .expect(400);
  });

  it('refuses a duplicate email', async () => {
    const body = { email: 'dupe@example.com', password: 'correcthorse99', displayName: 'First' };
    await request(app).post('/api/auth/register').send(body).expect(201);

    const res = await request(app).post('/api/auth/register').send(body).expect(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });
});

describe('POST /api/auth/login', () => {
  it('signs in with the right password', async () => {
    const { credentials } = await signUp();
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: credentials.email, password: credentials.password })
      .expect(200);

    expect(res.body.data.accessToken).toBeTruthy();
  });

  it('rejects a wrong password without revealing which field was wrong', async () => {
    const { credentials } = await signUp();
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: credentials.email, password: 'wrongpassword1' })
      .expect(401);

    expect(res.body.error.message).toBe('Incorrect email or password');
  });

  it('gives the same message for an unknown email', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ghost@example.com', password: 'correcthorse99' })
      .expect(401);

    expect(res.body.error.message).toBe('Incorrect email or password');
  });
});

describe('session lifecycle', () => {
  it('exchanges the refresh cookie for a fresh access token', async () => {
    const { cookie } = await signUp();
    const res = await request(app).post('/api/auth/refresh').set('Cookie', cookie).expect(200);
    expect(res.body.data.accessToken).toBeTruthy();
  });

  it('invalidates the old refresh token after rotation', async () => {
    const { cookie } = await signUp();
    await request(app).post('/api/auth/refresh').set('Cookie', cookie).expect(200);

    // Replaying the same cookie must fail — that's the whole point of rotating.
    await request(app).post('/api/auth/refresh').set('Cookie', cookie).expect(401);
  });

  it('stops accepting the refresh token after logout', async () => {
    const { cookie } = await signUp();
    await request(app).post('/api/auth/logout').set('Cookie', cookie).expect(200);
    await request(app).post('/api/auth/refresh').set('Cookie', cookie).expect(401);
  });
});

describe('protected routes', () => {
  it('turns away requests with no token', async () => {
    await request(app).get('/api/wallet').expect(401);
  });

  it('turns away a forged token', async () => {
    await request(app)
      .get('/api/wallet')
      .set('Authorization', 'Bearer not.a.real.token')
      .expect(401);
  });

  it('lets a signed-in user through', async () => {
    const trader = await signUp();
    await trader.get('/api/auth/me').expect(200);
  });
});
