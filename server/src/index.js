import http from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { disconnectPrisma, prisma } from './lib/prisma.js';
import { feed } from './market/binanceFeed.js';
import { watcher } from './engine/watcher.js';
import { gateway } from './ws/gateway.js';

const server = http.createServer(createApp());
gateway.attach(server);

async function main() {
  // Fail fast if the DB is unreachable — better than accepting traffic and
  // 500ing every request.
  await prisma.$queryRaw`SELECT 1`;
  logger.info('database connected');

  feed.start();
  watcher.start();

  server.listen(env.PORT, () => {
    logger.info(`api listening on :${env.PORT} (${env.NODE_ENV})`);
  });
}

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');

  // Stop taking new work, then let in-flight requests finish before we cut the
  // DB — a trade half-committed at shutdown is the one thing we can't have.
  const forced = setTimeout(() => {
    logger.error('graceful shutdown timed out, forcing exit');
    process.exit(1);
  }, 10_000);
  forced.unref();

  gateway.close();
  feed.stop();
  server.close(async () => {
    await disconnectPrisma();
    clearTimeout(forced);
    logger.info('bye');
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('unhandledRejection', (err) => {
  logger.error({ err }, 'unhandled rejection');
});

main().catch((err) => {
  logger.error({ err }, 'failed to start');
  process.exit(1);
});
