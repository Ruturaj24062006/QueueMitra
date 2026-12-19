import * as fs from 'node:fs';
import * as path from 'node:path';
import { getPool } from '../repositories/db.js';
import { runMigrations, type MigrationRunResult } from '../db/migrator.js';
import { logger } from '../utils/logger.js';

export interface MigrationHandlerResult extends MigrationRunResult {
  ok: true;
}

function resolveMigrationsDir(): string {
  const candidates = [
    process.env.MIGRATIONS_DIR,
    path.resolve(process.cwd(), 'migrations'),
    path.resolve(process.cwd(), 'backend/migrations'),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error('SQL migrations directory was not found in the Lambda bundle.');
}

/**
 * Temporary one-time AWS Lambda handler to apply pending PostgreSQL SQL migrations
 * inside the private VPC against Amazon RDS.
 */
export async function handler(): Promise<MigrationHandlerResult> {
  const migrationsDir = resolveMigrationsDir();
  const pool = await getPool();

  try {
    const result = await runMigrations(pool, migrationsDir);
    logger.info('Temporary database migration execution completed', {
      appliedNow: result.appliedNow,
      alreadyApplied: result.alreadyApplied,
    });
    return {
      ok: true,
      appliedNow: result.appliedNow,
      alreadyApplied: result.alreadyApplied,
    };
  } catch (err) {
    logger.error('Temporary database migration execution failed', {
      errorMessage: err instanceof Error ? err.message : 'Unknown error',
    });
    throw err;
  }
}
