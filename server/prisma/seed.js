/**
 * Seeds a demo account so the app is usable the moment it's deployed, and so
 * reviewers have credentials without having to register.
 *
 * Idempotent: safe to run against an existing database.
 */
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const DEMO = {
  email: 'demo@bitshift.app',
  password: 'demotrader2024',
  displayName: 'Demo Trader',
};

async function main() {
  const passwordHash = await bcrypt.hash(DEMO.password, 12);
  const startingCash = process.env.SIGNUP_BONUS_USDT ?? '100000';

  const user = await prisma.user.upsert({
    where: { email: DEMO.email },
    update: { passwordHash },
    create: {
      email: DEMO.email,
      displayName: DEMO.displayName,
      passwordHash,
      balances: { create: { asset: 'USDT', free: startingCash, locked: 0 } },
    },
  });

  console.log(`seeded ${user.email} / ${DEMO.password}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
