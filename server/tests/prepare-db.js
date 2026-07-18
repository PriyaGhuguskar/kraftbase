/**
 * Makes `npm test` work from a clean checkout.
 *
 * The test database needs to exist and be migrated before vitest starts.
 * Doing it here rather than in the README means one less step to get wrong,
 * and the tests can't silently run against an unmigrated schema.
 */
import { execFileSync } from 'node:child_process';
import { config } from 'dotenv';

config({ path: new URL('../../.env', import.meta.url) });

const testUrl =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL?.replace(/\/(\w+)(\?|$)/, '/$1_test$2');

if (!testUrl) {
  console.error('Set DATABASE_URL (or TEST_DATABASE_URL) before running tests.');
  process.exit(1);
}

// Refuse to point the suite at the development database — the first thing the
// tests do is truncate every table.
if (testUrl === process.env.DATABASE_URL) {
  console.error('TEST_DATABASE_URL must differ from DATABASE_URL: the suite wipes its database.');
  process.exit(1);
}

const dbName = new URL(testUrl).pathname.slice(1);

// `migrate deploy` creates the database if it's missing, so this one call both
// provisions and migrates it.
execFileSync('npx', ['prisma', 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'], {
  env: { ...process.env, DATABASE_URL: testUrl },
  stdio: ['ignore', 'pipe', 'pipe'],
  cwd: new URL('..', import.meta.url).pathname,
});

console.log(`test database ready: ${dbName}`);
