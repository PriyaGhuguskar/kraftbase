import { config } from 'dotenv';

// Load the repo-root .env, then force test-mode overrides. Tests run against a
// separate database so a stray `npm test` can never wipe development data.
config({ path: new URL('../../.env', import.meta.url) });

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL.replace(/\/(\w+)(\?|$)/, '/bitshift_test$2');
process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(48);
process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(48);
