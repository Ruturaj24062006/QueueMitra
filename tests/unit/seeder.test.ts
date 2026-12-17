import { describe, it, expect } from 'vitest';
import {
  DEMO_ASSIGNMENTS,
  DEMO_FACILITIES,
  DEMO_SERVICES,
  DEMO_USERS,
  seedDemoData,
} from '../../backend/src/db/seeder.js';
import { withTransaction } from '../../backend/src/repositories/db.js';

function createMockSeedClient() {
  const users = new Map<string, string>();
  const facilities = new Map<string, string>();
  const services = new Set<string>();
  const assignments = new Set<string>();
  let idCounter = 1;

  return {
    users,
    facilities,
    services,
    assignments,
    client: {
      query: async (sql: string, params?: unknown[]) => {
        const text = sql.trim();

        if (text.startsWith('INSERT INTO users')) {
          const sub = String(params?.[0]);
          if (!users.has(sub)) {
            users.set(sub, `uuid-user-${idCounter++}`);
          }
          return { rows: [{ id: users.get(sub)! }] };
        }

        if (text.startsWith('INSERT INTO facilities')) {
          const name = String(params?.[0]);
          if (!facilities.has(name)) {
            facilities.set(name, `uuid-fac-${idCounter++}`);
          }
          return { rows: [{ id: facilities.get(name)! }] };
        }

        if (text.startsWith('INSERT INTO services')) {
          const key = `${params?.[0]}::${params?.[1]}`;
          services.add(key);
          return { rows: [] };
        }

        if (text.startsWith('INSERT INTO facility_officers')) {
          const key = `${params?.[0]}::${params?.[1]}`;
          assignments.add(key);
          return { rows: [] };
        }

        return { rows: [] };
      },
    },
  };
}

describe('Demo Seed Data & Transaction Foundation', () => {
  it('seeds expected demo counts and is safe to run repeatedly without duplicates', async () => {
    expect(DEMO_USERS.filter((u) => u.role === 'ADMIN')).toHaveLength(1);
    expect(DEMO_USERS.filter((u) => u.role === 'OFFICER')).toHaveLength(2);
    expect(DEMO_USERS.filter((u) => u.role === 'CITIZEN')).toHaveLength(3);
    expect(DEMO_FACILITIES).toHaveLength(3);
    expect(new Set(DEMO_FACILITIES.map((f) => f.category)).size).toBe(3);

    const mock = createMockSeedClient();

    const first = await seedDemoData(mock.client as never);
    const second = await seedDemoData(mock.client as never);

    expect(first.usersUpserted).toBe(6);
    expect(second.facilitiesUpserted).toBe(3);
    expect(mock.users.size).toBe(DEMO_USERS.length);
    expect(mock.facilities.size).toBe(DEMO_FACILITIES.length);
    expect(mock.services.size).toBe(DEMO_SERVICES.length);
    expect(mock.assignments.size).toBe(DEMO_ASSIGNMENTS.length);
  });

  it('commits successful transactions and rolls back failed transactions', async () => {
    const ops: string[] = [];
    const mockPool = {
      connect: async () => ({
        query: async (sql: string) => {
          ops.push(sql);
          return { rows: [] };
        },
        release: () => ops.push('RELEASE'),
      }),
    };

    const okResult = await withTransaction(async (client) => {
      await client.query('SELECT 1');
      return 'done';
    }, mockPool as never);

    expect(okResult).toBe('done');
    expect(ops).toEqual(['BEGIN', 'SELECT 1', 'COMMIT', 'RELEASE']);

    ops.length = 0;
    await expect(
      withTransaction(async (client) => {
        await client.query('INSERT FAIL');
        throw new Error('boom');
      }, mockPool as never)
    ).rejects.toThrow('boom');

    expect(ops).toEqual(['BEGIN', 'INSERT FAIL', 'ROLLBACK', 'RELEASE']);
  });
});
