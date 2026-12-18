import { describe, expect, it, vi } from 'vitest';
import {
  processExpiredGraceToken,
  startTokenGracePeriod,
} from '../../backend/src/services/graceTimer.js';

const TOKEN_ID = '11111111-1111-4111-8111-111111111111';
const QUEUE_ID = '22222222-2222-4222-8222-222222222222';
const CITIZEN_ID = '33333333-3333-4333-8333-333333333333';

describe('Step 8.2: EventBridge-Driven No-Show Grace Workflow', () => {
  it('initializes normal 10-minute grace period and prevents duplicate overwrite', async () => {
    const now = new Date('2026-01-15T05:00:00.000Z');
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ id: TOKEN_ID }] })
      .mockResolvedValueOnce({ rows: [] }); // already has grace_expires_at

    const first = await startTokenGracePeriod({ query }, { tokenId: TOKEN_ID, now });
    expect(first).toEqual({
      graceMinutes: 10,
      isFogExtended: false,
      graceExpiresAt: '2026-01-15T05:10:00.000Z',
    });

    const second = await startTokenGracePeriod({ query }, { tokenId: TOKEN_ID, now });
    expect(second).toBeNull();
  });

  it('initializes extended 20-minute grace period in fog conditions', async () => {
    const now = new Date('2026-01-15T05:00:00.000Z');
    const query = vi.fn().mockResolvedValue({ rows: [{ id: TOKEN_ID }] });

    const res = await startTokenGracePeriod(
      { query },
      { tokenId: TOKEN_ID, weather: { weatherCode: 45, visibilityMeters: 500 }, now }
    );
    expect(res).toEqual({
      graceMinutes: 20,
      isFogExtended: true,
      graceExpiresAt: '2026-01-15T05:20:00.000Z',
    });
  });

  it('marks an eligible expired BOOKED token as NO_SHOW once and skips on repeat', async () => {
    let currentStatus = 'BOOKED';
    const auditLogs: string[] = [];
    const notifications: string[] = [];

    const txRunner = (async (fn: (client: unknown) => Promise<unknown>) =>
      fn({
        query: vi.fn(async (sql: string) => {
          if (sql.includes('FOR UPDATE OF t, q')) {
            return {
              rows: [
                {
                  id: TOKEN_ID,
                  queue_id: QUEUE_ID,
                  citizen_user_id: CITIZEN_ID,
                  token_number: 5,
                  status: currentStatus,
                  grace_expires_at: '2026-01-15T05:10:00.000Z',
                  queue_status: 'OPEN',
                },
              ],
            };
          }
          if (sql.includes("SET status = 'NO_SHOW'")) {
            currentStatus = 'NO_SHOW';
            return { rows: [{ id: TOKEN_ID }] };
          }
          if (sql.includes('INSERT INTO audit_logs')) {
            auditLogs.push('AUTO_NO_SHOW_GRACE_EXPIRED');
            return { rows: [] };
          }
          if (sql.includes('INSERT INTO notifications')) {
            notifications.push('TOKEN_NO_SHOW');
            return { rows: [] };
          }
          return { rows: [] };
        }),
      })) as never;

    const nowAfterExpiry = new Date('2026-01-15T05:15:00.000Z');
    const first = await processExpiredGraceToken(TOKEN_ID, QUEUE_ID, nowAfterExpiry, txRunner);
    expect(first.markedNoShow).toBe(true);
    expect(auditLogs).toHaveLength(1);
    expect(notifications).toHaveLength(1);

    // Repeated sweeper run is idempotent
    const second = await processExpiredGraceToken(TOKEN_ID, QUEUE_ID, nowAfterExpiry, txRunner);
    expect(second.markedNoShow).toBe(false);
    expect(auditLogs).toHaveLength(1);
    expect(notifications).toHaveLength(1);
  });

  it('never marks ARRIVED, CANCELLED, or SERVING tokens as NO_SHOW', async () => {
    for (const status of ['ARRIVED', 'CANCELLED', 'SERVING']) {
      const txRunner = (async (fn: (client: unknown) => Promise<unknown>) =>
        fn({
          query: vi.fn(async () => ({
            rows: [
              {
                id: TOKEN_ID,
                queue_id: QUEUE_ID,
                citizen_user_id: CITIZEN_ID,
                token_number: 5,
                status,
                grace_expires_at: '2026-01-15T05:10:00.000Z',
                queue_status: 'OPEN',
              },
            ],
          })),
        })) as never;

      const res = await processExpiredGraceToken(
        TOKEN_ID,
        QUEUE_ID,
        new Date('2026-01-15T05:15:00.000Z'),
        txRunner
      );
      expect(res.markedNoShow).toBe(false);
      expect(res.reason).toContain(status);
    }
  });
});
