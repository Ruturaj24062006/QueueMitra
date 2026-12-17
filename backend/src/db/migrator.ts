import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { Pool, PoolClient } from 'pg';

export interface MigrationRecord {
  filename: string;
  checksum: string;
  applied_at?: string;
}

export interface MigrationStatus {
  applied: string[];
  pending: string[];
}

export interface MigrationRunResult {
  appliedNow: string[];
  alreadyApplied: string[];
}

export interface QueryableClient {
  query: PoolClient['query'];
}

export const MIGRATIONS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  id SERIAL PRIMARY KEY,
  filename VARCHAR(255) NOT NULL UNIQUE,
  checksum VARCHAR(64) NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`.trim();

export function computeChecksum(sqlContent: string): string {
  return crypto.createHash('sha256').update(sqlContent, 'utf8').digest('hex');
}

export async function listSqlMigrationFiles(migrationsDir: string): Promise<string[]> {
  const entries = await fs.readdir(migrationsDir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

export async function ensureMigrationsTable(client: QueryableClient): Promise<void> {
  await client.query(MIGRATIONS_TABLE_SQL);
}

export async function getAppliedMigrations(
  client: QueryableClient
): Promise<MigrationRecord[]> {
  await ensureMigrationsTable(client);
  const result = await client.query<MigrationRecord>(
    'SELECT filename, checksum, applied_at FROM schema_migrations ORDER BY filename ASC'
  );
  return result.rows;
}

export async function getMigrationStatus(
  client: QueryableClient,
  migrationsDir: string
): Promise<MigrationStatus> {
  const allFiles = await listSqlMigrationFiles(migrationsDir);
  const appliedRecords = await getAppliedMigrations(client);
  const appliedSet = new Set(appliedRecords.map((r) => r.filename));

  return {
    applied: allFiles.filter((f) => appliedSet.has(f)),
    pending: allFiles.filter((f) => !appliedSet.has(f)),
  };
}

export async function runMigrations(
  pool: Pick<Pool, 'connect'>,
  migrationsDir: string
): Promise<MigrationRunResult> {
  const allFiles = await listSqlMigrationFiles(migrationsDir);
  const appliedNow: string[] = [];
  const alreadyApplied: string[] = [];

  const client = await pool.connect();
  try {
    await ensureMigrationsTable(client);
    const appliedRecords = await getAppliedMigrations(client);
    const appliedMap = new Map(appliedRecords.map((r) => [r.filename, r.checksum]));

    for (const filename of allFiles) {
      const fullPath = path.join(migrationsDir, filename);
      const sqlContent = await fs.readFile(fullPath, 'utf8');
      const checksum = computeChecksum(sqlContent);

      const existingChecksum = appliedMap.get(filename);
      if (existingChecksum) {
        if (existingChecksum !== checksum) {
          throw new Error(
            `Checksum mismatch for already-applied migration "${filename}". Never modify applied migrations.`
          );
        }
        alreadyApplied.push(filename);
        continue;
      }

      await client.query('BEGIN');
      try {
        await client.query(sqlContent);
        await client.query(
          'INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)',
          [filename, checksum]
        );
        await client.query('COMMIT');
        appliedNow.push(filename);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    return { appliedNow, alreadyApplied };
  } finally {
    client.release();
  }
}
