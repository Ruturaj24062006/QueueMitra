import { closePool, withTransaction } from '../src/repositories/db.js';
import { seedDemoData } from '../src/db/seeder.js';

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Demo seed script (seed.ts) must not be executed when NODE_ENV=production');
  }
  try {
    const summary = await withTransaction(async (client) => seedDemoData(client));
    console.log('Seed completed successfully:', summary);
  } finally {
    await closePool();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
