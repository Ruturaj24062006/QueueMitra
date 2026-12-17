import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  computeChecksum,
  getMigrationStatus,
  runMigrations,
} from '../../backend/src/db/migrator.js';

interface RecordedMigration {
  filename: string;
  checksum: string;
}

function createMockPool(options?: { failOnSql?: string }) {
  const applied: RecordedMigration[] = [];
  const executedSql: string[] = [];
  let inTx = false;
  let pendingRecord: RecordedMigration | null = null;

  const client = {
    query: async (sql: string, params?: unknown[]) => {
      const normalized = sql.trim();
      executedSql.push(normalized);

      if (normalized === 'BEGIN') {
        inTx = true;
        pendingRecord = null;
        return { rows: [] };
      }
      if (normalized === 'COMMIT') {
        if (pendingRecord) {
          applied.push(pendingRecord);
          pendingRecord = null;
        }
        inTx = false;
        return { rows: [] };
      }
      if (normalized === 'ROLLBACK') {
        pendingRecord = null;
        inTx = false;
        return { rows: [] };
      }
      if (normalized.startsWith('SELECT filename, checksum')) {
        return { rows: [...applied] };
      }
      if (normalized.startsWith('INSERT INTO schema_migrations')) {
        const rec = {
          filename: String(params?.[0]),
          checksum: String(params?.[1]),
        };
        if (inTx) {
          pendingRecord = rec;
        } else {
          applied.push(rec);
        }
        return { rows: [] };
      }
      if (options?.failOnSql && normalized.includes(options.failOnSql)) {
        throw new Error('Simulated SQL syntax/constraint failure');
      }

      return { rows: [] };
    },
    release: () => {},
  };

  return {
    pool: {
      connect: async () => client,
      query: client.query,
    },
    applied,
    executedSql,
  };
}

describe('PostgreSQL Migration System & Initial Schema', () => {
  it('applies pending migrations in order and prevents duplicate execution', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qm-mig-'));
    await fs.writeFile(path.join(tmpDir, '001_first.sql'), 'CREATE TABLE t1 (id UUID);');
    await fs.writeFile(path.join(tmpDir, '002_second.sql'), 'CREATE TABLE t2 (id UUID);');

    const { pool, applied } = createMockPool();

    const firstRun = await runMigrations(pool as never, tmpDir);
    expect(firstRun.appliedNow).toEqual(['001_first.sql', '002_second.sql']);
    expect(firstRun.alreadyApplied).toEqual([]);
    expect(applied).toHaveLength(2);

    const status = await getMigrationStatus(pool as never, tmpDir);
    expect(status.applied).toEqual(['001_first.sql', '002_second.sql']);
    expect(status.pending).toEqual([]);

    const secondRun = await runMigrations(pool as never, tmpDir);
    expect(secondRun.appliedNow).toEqual([]);
    expect(secondRun.alreadyApplied).toEqual(['001_first.sql', '002_second.sql']);

    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('rolls back a failed migration and does not record it', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qm-mig-fail-'));
    await fs.writeFile(path.join(tmpDir, '001_broken.sql'), 'CREATE TABLE FAIL_HERE ();');

    const { pool, applied, executedSql } = createMockPool({ failOnSql: 'FAIL_HERE' });

    await expect(runMigrations(pool as never, tmpDir)).rejects.toThrow(
      /Simulated SQL syntax\/constraint failure/
    );
    expect(executedSql).toContain('ROLLBACK');
    expect(applied).toHaveLength(0);

    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('detects checksum mismatches on already-applied migrations', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qm-mig-chk-'));
    const file = path.join(tmpDir, '001_init.sql');
    await fs.writeFile(file, 'CREATE TABLE t1 (id UUID);');

    const { pool } = createMockPool();
    await runMigrations(pool as never, tmpDir);

    await fs.writeFile(file, 'CREATE TABLE t1 (id UUID, modified TEXT);');
    await expect(runMigrations(pool as never, tmpDir)).rejects.toThrow(/Checksum mismatch/);
    expect(computeChecksum('abc')).not.toBe(computeChecksum('abcd'));

    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('defines all 8 required tables and integrity constraints in 001_initial_schema.sql', async () => {
    const schemaPath = path.resolve(
      process.cwd(),
      'backend/migrations/001_initial_schema.sql'
    );
    const sql = await fs.readFile(schemaPath, 'utf8');

    const expectedTables = [
      'CREATE TABLE users',
      'CREATE TABLE facilities',
      'CREATE TABLE facility_officers',
      'CREATE TABLE services',
      'CREATE TABLE queues',
      'CREATE TABLE tokens',
      'CREATE TABLE notifications',
      'CREATE TABLE audit_logs',
    ];
    for (const tableStmt of expectedTables) {
      expect(sql).toContain(tableStmt);
    }

    // Key integrity constraints
    expect(sql).toContain('cognito_sub VARCHAR(128) NOT NULL UNIQUE');
    expect(sql).not.toMatch(/password_hash|password\s+VARCHAR/i);
    expect(sql).toContain('uq_facility_officers_active');
    expect(sql).toContain('CONSTRAINT uq_queues_service_date UNIQUE (service_id, queue_date)');
    expect(sql).toContain('CONSTRAINT uq_tokens_queue_number UNIQUE (queue_id, token_number)');
    expect(sql).toContain('REFERENCES users(id)');
    expect(sql).toContain('REFERENCES facilities(id)');
    expect(sql).toContain('REFERENCES services(id)');
    expect(sql).toContain('REFERENCES queues(id)');
  });
});
