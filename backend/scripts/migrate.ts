import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, getPool } from '../src/repositories/db.js';
import { getMigrationStatus, runMigrations } from '../src/db/migrator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const migrationsDir = path.resolve(__dirname, '../migrations');

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'up';
  const pool = await getPool();

  try {
    if (command === 'status') {
      const status = await getMigrationStatus(pool, migrationsDir);
      console.log('Applied migrations:', status.applied.length ? status.applied : 'none');
      console.log('Pending migrations:', status.pending.length ? status.pending : 'none');
      return;
    }

    if (command === 'up') {
      const result = await runMigrations(pool, migrationsDir);
      console.log('Applied now:', result.appliedNow.length ? result.appliedNow : 'none');
      console.log('Already applied:', result.alreadyApplied.length ? result.alreadyApplied : 'none');
      return;
    }

    throw new Error(`Unknown migrate command "${command}". Use "up" or "status".`);
  } finally {
    await closePool();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
