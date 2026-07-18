import { fileURLToPath } from 'node:url';
import path from 'node:path';
import dotenv from 'dotenv';

// One .env at the repo root is the source of truth for both workspaces. The
// Prisma CLI only auto-loads ./.env relative to itself, so point it upwards.
const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../.env') });

export default {
  schema: path.join(here, 'prisma', 'schema.prisma'),
  migrations: {
    seed: 'node prisma/seed.js',
  },
};
