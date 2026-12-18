import * as path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { resetEnvCache } from '../../backend/src/config/env.js';
import { closePool, getPool, withTransaction } from '../../backend/src/repositories/db.js';
import { runMigrations } from '../../backend/src/db/migrator.js';
import { seedDemoData } from '../../backend/src/db/seeder.js';
import { bookTokenInQueue, cancelCitizenToken } from '../../backend/src/repositories/tokenRepo.js';
import {
  callNextToken,
  openTodayQueue,
  startTokenService,
} from '../../backend/src/repositories/queueRepo.js';
import { ConflictError } from '../../backend/src/utils/errors.js';

const runLive = process.env.RUN_LIVE_PG_TESTS === 'true';

describe.skipIf(!runLive)('Step 15.1: Live PostgreSQL 16 Integration & Concurrency Tests', () => {
  let pool: Pool;
  const migrationsDir = path.resolve(process.cwd(), 'backend/migrations');

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_HOST = process.env.DATABASE_HOST ?? '127.0.0.1';
    process.env.DATABASE_PORT = process.env.DATABASE_PORT ?? '5433';
    process.env.DATABASE_NAME = process.env.DATABASE_NAME ?? 'queuemitra_test';
    process.env.DATABASE_USER = process.env.DATABASE_USER ?? 'queuemitra_dev';
    process.env.DATABASE_PASSWORD = process.env.DATABASE_PASSWORD ?? 'queuemitra_local_pw';
    delete process.env.DATABASE_SECRET_ARN;
    resetEnvCache();

    pool = await getPool();
    await runMigrations(pool, migrationsDir);
  });

  afterAll(async () => {
    await closePool();
    resetEnvCache();
  });

  async function resetTestTables() {
    await pool.query(`
      TRUNCATE TABLE
        notifications,
        audit_logs,
        tokens,
        queues,
        facility_operating_hours,
        services,
        facility_officers,
        facilities,
        users
      RESTART IDENTITY CASCADE
    `);
  }

  async function seedBaseFixtures() {
    await withTransaction(async (client) => seedDemoData(client), pool);

    const adminRes = await pool.query<{ id: string }>(
      `SELECT id FROM users WHERE role = 'ADMIN' LIMIT 1`
    );
    const officerRes = await pool.query<{ id: string }>(
      `SELECT id FROM users WHERE role = 'OFFICER' ORDER BY email ASC LIMIT 1`
    );
    const citizensRes = await pool.query<{ id: string }>(
      `SELECT id FROM users WHERE role = 'CITIZEN' ORDER BY email ASC`
    );
    const svcRes = await pool.query<{ id: string; facility_id: string }>(
      `SELECT s.id, s.facility_id
       FROM services s
       JOIN facility_officers fo ON fo.facility_id = s.facility_id
       WHERE fo.officer_user_id = $1 AND fo.status = 'ACTIVE'
       ORDER BY s.name ASC
       LIMIT 1`,
      [officerRes.rows[0].id]
    );

    return {
      adminId: adminRes.rows[0].id,
      officerId: officerRes.rows[0].id,
      citizenIds: citizensRes.rows.map((r) => r.id),
      serviceId: svcRes.rows[0].id,
      facilityId: svcRes.rows[0].facility_id,
    };
  }

  beforeEach(async () => {
    await resetTestTables();
  });

  it('1. verifies PostgreSQL 16 version, idempotent migrations, and repeatable seeding', async () => {
    const verRes = await pool.query<{ version: string }>('SELECT version()');
    expect(verRes.rows[0].version).toContain('PostgreSQL 16');

    const rerun = await runMigrations(pool, migrationsDir);
    expect(rerun.appliedNow).toEqual([]);
    expect(rerun.alreadyApplied).toEqual([
      '001_initial_schema.sql',
      '002_facility_rejection_reason.sql',
      '003_facility_operating_hours.sql',
      '004_token_cancellation_and_active_unique.sql',
      '005_remaining_features_schema.sql',
      '006_sms_dedup_keys.sql',
    ]);

    const firstSeed = await withTransaction((c) => seedDemoData(c), pool);
    const secondSeed = await withTransaction((c) => seedDemoData(c), pool);
    expect(firstSeed.usersUpserted).toBe(6);
    expect(secondSeed.facilitiesUpserted).toBe(3);

    const userCount = await pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM users');
    expect(Number(userCount.rows[0].count)).toBe(6);
  });

  it('2. enforces foreign keys, check constraints, unique constraints, and transaction rollback', async () => {
    const fixtures = await seedBaseFixtures();

    // Foreign key violation
    await expect(
      pool.query(
        `INSERT INTO facilities (name, category, address, city, state, postal_code, created_by)
         VALUES ('Bad Fac', 'HOSPITAL', '1 Rd', 'Shimla', 'HP', '171001', '00000000-0000-0000-0000-000000000099')`
      )
    ).rejects.toThrow(/foreign key/i);

    // Check constraint on operating hours (opening_time >= closing_time)
    await expect(
      pool.query(
        `INSERT INTO facility_operating_hours (facility_id, day_of_week, opening_time, closing_time, is_closed)
         VALUES ($1, 'MONDAY', '18:00', '09:00', FALSE)`,
        [fixtures.facilityId]
      )
    ).rejects.toThrow(/chk_operating_hours_valid/);

    // Transaction rollback
    await expect(
      withTransaction(async (client) => {
        await client.query(
          `INSERT INTO users (cognito_sub, full_name, email, role, is_active)
           VALUES ('rollback-sub', 'Rollback User', 'rollback@queuemitra.example', 'CITIZEN', TRUE)`
        );
        throw new Error('Force rollback');
      }, pool)
    ).rejects.toThrow('Force rollback');

    const checkUser = await pool.query(
      `SELECT id FROM users WHERE cognito_sub = 'rollback-sub'`
    );
    expect(checkUser.rows).toHaveLength(0);
  });

  it('3. handles concurrent bookings with unique sequential token numbers and notifications', async () => {
    const fixtures = await seedBaseFixtures();
    const queue = await openTodayQueue(fixtures.serviceId, fixtures.officerId);

    const [t1, t2] = await Promise.all([
      bookTokenInQueue(queue.id, fixtures.citizenIds[0], fixtures.serviceId),
      bookTokenInQueue(queue.id, fixtures.citizenIds[1], fixtures.serviceId),
    ]);

    expect([t1.tokenNumber, t2.tokenNumber].sort((a, b) => a - b)).toEqual([1, 2]);

    const qRow = await pool.query<{ next_token_number: number }>(
      'SELECT next_token_number FROM queues WHERE id = $1',
      [queue.id]
    );
    expect(qRow.rows[0].next_token_number).toBe(3);

    // Both citizens received TOKEN_BOOKED notifications in the same transaction
    const ntfRes = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM notifications WHERE notification_type = 'TOKEN_BOOKED'`
    );
    expect(Number(ntfRes.rows[0].count)).toBe(2);
  });

  it('4. prevents duplicate active booking by the same citizen and enforces daily capacity', async () => {
    const fixtures = await seedBaseFixtures();

    // Set daily_capacity = 2 on the test service
    await pool.query('UPDATE services SET daily_capacity = 2 WHERE id = $1', [fixtures.serviceId]);
    const queue = await openTodayQueue(fixtures.serviceId, fixtures.officerId);

    // Same citizen concurrent double-booking: exactly 1 succeeds, 1 fails with ConflictError
    const dupResults = await Promise.allSettled([
      bookTokenInQueue(queue.id, fixtures.citizenIds[0], fixtures.serviceId),
      bookTokenInQueue(queue.id, fixtures.citizenIds[0], fixtures.serviceId),
    ]);
    const dupFulfilled = dupResults.filter((r) => r.status === 'fulfilled');
    const dupRejected = dupResults.filter((r) => r.status === 'rejected');
    expect(dupFulfilled).toHaveLength(1);
    expect(dupRejected).toHaveLength(1);
    expect((dupRejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictError);

    // Capacity = 2: 2 more citizens try to book remaining 1 slot simultaneously
    const capResults = await Promise.allSettled([
      bookTokenInQueue(queue.id, fixtures.citizenIds[1], fixtures.serviceId),
      bookTokenInQueue(queue.id, fixtures.citizenIds[2], fixtures.serviceId),
    ]);
    const capFulfilled = capResults.filter((r) => r.status === 'fulfilled');
    const capRejected = capResults.filter((r) => r.status === 'rejected');
    expect(capFulfilled).toHaveLength(1);
    expect(capRejected).toHaveLength(1);
    expect((capRejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictError);

    // Failed booking did not create extra notifications
    const ntfRes = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM notifications WHERE notification_type = 'TOKEN_BOOKED'`
    );
    expect(Number(ntfRes.rows[0].count)).toBe(2);
  });

  it('5. enforces single SERVING token under concurrent call-next and safe cancel vs start race', async () => {
    const fixtures = await seedBaseFixtures();
    const queue = await openTodayQueue(fixtures.serviceId, fixtures.officerId);

    const tok1 = await bookTokenInQueue(queue.id, fixtures.citizenIds[0], fixtures.serviceId);
    const tok2 = await bookTokenInQueue(queue.id, fixtures.citizenIds[1], fixtures.serviceId);

    // Concurrent call-next: only 1 succeeds, other gets ConflictError
    const callResults = await Promise.allSettled([
      callNextToken(queue.id, fixtures.officerId),
      callNextToken(queue.id, fixtures.officerId),
    ]);
    expect(callResults.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(callResults.filter((r) => r.status === 'rejected')).toHaveLength(1);

    const servingCount = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM tokens WHERE queue_id = $1 AND status = 'SERVING'`,
      [queue.id]
    );
    expect(Number(servingCount.rows[0].count)).toBe(1);

    // Complete tok1 so queue has no SERVING token
    await pool.query(
      `UPDATE tokens SET status = 'COMPLETED', completed_at = NOW() WHERE id = $1`,
      [tok1.id]
    );

    // Concurrent cancel vs start on tok2: only 1 succeeds!
    const raceResults = await Promise.allSettled([
      cancelCitizenToken(tok2.id, fixtures.citizenIds[1]),
      startTokenService(queue.id, tok2.id, fixtures.officerId),
    ]);
    expect(raceResults.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(raceResults.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });
});
