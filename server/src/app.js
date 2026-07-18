import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import pinoHttp from 'pino-http';

import { env, isTest } from './config/env.js';
import { logger } from './lib/logger.js';
import { ok } from './lib/response.js';
import { apiLimiter } from './middleware/rateLimit.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';

import authRoutes from './modules/auth/auth.routes.js';
import walletRoutes from './modules/wallet/wallet.routes.js';
import orderRoutes from './modules/orders/orders.routes.js';
import tradeRoutes from './modules/trades/trades.routes.js';
import marketRoutes from './modules/market/market.routes.js';
import leaderboardRoutes from './modules/leaderboard/leaderboard.routes.js';
import { feed } from './market/binanceFeed.js';

export function createApp() {
  const app = express();

  // Behind a proxy in prod (Fly/Render/nginx) — needed for correct client IPs,
  // which the rate limiter keys on.
  app.set('trust proxy', 1);

  app.use(
    helmet({
      // The SPA is served from this same origin in production; the default CSP
      // would block its own bundle and the Google Fonts stylesheet.
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    })
  );
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(',').map((s) => s.trim()),
      credentials: true, // the refresh cookie has to cross origins
    })
  );
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  if (!isTest) app.use(pinoHttp({ logger }));

  app.get('/health', (_req, res) =>
    ok(res, {
      status: 'ok',
      uptime: Math.round(process.uptime()),
      binance: feed.status(),
    })
  );

  app.use('/api', apiLimiter);
  app.use('/api/auth', authRoutes);
  app.use('/api/wallet', walletRoutes);
  app.use('/api/orders', orderRoutes);
  app.use('/api/trades', tradeRoutes);
  app.use('/api/market', marketRoutes);
  app.use('/api/leaderboard', leaderboardRoutes);

  // In production the API also serves the built SPA, so the whole thing is one
  // deployable and the refresh cookie stays same-origin.
  const webDist = path.resolve(fileURLToPath(new URL('../../web/dist', import.meta.url)));
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));

    // Client-side routing: anything that isn't an API call gets index.html.
    app.get(/^(?!\/api|\/health|\/ws).*/, (_req, res) =>
      res.sendFile(path.join(webDist, 'index.html'))
    );
    logger.info({ webDist }, 'serving built frontend');
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
