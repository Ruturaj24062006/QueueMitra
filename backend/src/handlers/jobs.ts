import { query, withTransaction } from '../repositories/db.js';
import { createInAppNotification } from '../repositories/notificationRepo.js';
import {
  processExpiredGraceToken,
  startTokenGracePeriod,
} from '../services/graceTimer.js';
import { getBusinessDateIST } from '../utils/date.js';
import { logger } from '../utils/logger.js';

export interface ScheduledJobsSummary {
  expiredGraceProcessed: number;
  expiredGraceMarkedNoShow: number;
  remindersSent: number;
  queuesAutoClosed: number;
  errors: number;
}

export interface ScheduledJobsDeps {
  queryFn?: typeof query;
  txRunner?: typeof withTransaction;
  processGraceFn?: typeof processExpiredGraceToken;
  nowFn?: () => Date;
}

/**
 * EventBridge 5-minute scheduled job handler:
 * 1. Process expired no-show grace timers.
 * 2. Send idempotent turn-approaching reminders.
 * 3. Auto-close queues from previous IST business dates.
 */
export async function handler(
  _event: unknown = {},
  deps: ScheduledJobsDeps = {}
): Promise<ScheduledJobsSummary> {
  const runQuery = deps.queryFn ?? query;
  const runTx = deps.txRunner ?? withTransaction;
  const processGrace = deps.processGraceFn ?? processExpiredGraceToken;
  const now = (deps.nowFn ?? (() => new Date()))();
  const todayIST = getBusinessDateIST(now);

  const summary: ScheduledJobsSummary = {
    expiredGraceProcessed: 0,
    expiredGraceMarkedNoShow: 0,
    remindersSent: 0,
    queuesAutoClosed: 0,
    errors: 0,
  };

  // 1. Expired grace timers
  try {
    const expiredRes = await runQuery<{ id: string; queue_id: string }>(
      `
      SELECT id, queue_id
      FROM tokens
      WHERE status = 'BOOKED'
        AND grace_expires_at IS NOT NULL
        AND grace_expires_at <= $1
      LIMIT 100
      `,
      [now.toISOString()]
    );

    for (const row of expiredRes.rows) {
      summary.expiredGraceProcessed += 1;
      try {
        const res = await processGrace(row.id, row.queue_id, now);
        if (res.markedNoShow) {
          summary.expiredGraceMarkedNoShow += 1;
        }
      } catch (err) {
        summary.errors += 1;
        logger.error('Failed processing grace timer token', {
          tokenId: row.id,
          errorMessage: err instanceof Error ? err.message : 'Unknown error',
        });
      }
    }
  } catch (err) {
    summary.errors += 1;
    logger.error('Expired grace query failed', {
      errorMessage: err instanceof Error ? err.message : 'Unknown error',
    });
  }

  // 2. Idempotent turn-approaching reminders (next 2 waiting citizens in OPEN queues)
  try {
    const candidateRes = await runQuery<{
      token_id: string;
      citizen_user_id: string;
      token_number: number;
      facility_name: string;
      service_name: string;
      rn: number;
    }>(
      `
      WITH ranked AS (
        SELECT
          t.id AS token_id,
          t.citizen_user_id,
          t.token_number,
          f.name AS facility_name,
          s.name AS service_name,
          ROW_NUMBER() OVER (
            PARTITION BY t.queue_id
            ORDER BY COALESCE(t.queue_position, t.token_number) ASC, t.token_number ASC
          ) AS rn
        FROM tokens t
        JOIN queues q ON q.id = t.queue_id
        JOIN services s ON s.id = q.service_id
        JOIN facilities f ON f.id = s.facility_id
        WHERE q.status = 'OPEN'
          AND q.queue_date = $1::date
          AND t.status = 'BOOKED'
          AND t.citizen_user_id IS NOT NULL
      )
      SELECT r.*
      FROM ranked r
      WHERE r.rn <= 2
        AND NOT EXISTS (
          SELECT 1 FROM notifications n
          WHERE n.user_id = r.citizen_user_id
            AND n.notification_type = 'LEAVE_NOW_REMINDER'
            AND n.created_at >= NOW() - INTERVAL '30 minutes'
            AND n.message LIKE '%' || r.token_number::text || '%'
        )
      LIMIT 100
      `,
      [todayIST]
    );

    for (const c of candidateRes.rows) {
      try {
        await runTx(async (client) => {
          if (Number(c.rn) === 1) {
            await startTokenGracePeriod(client, { tokenId: c.token_id, now });
          }
          await createInAppNotification(client, {
            userId: c.citizen_user_id,
            title: `Your Turn Is Approaching (#${c.token_number})`,
            message: `Token #${c.token_number} at ${c.facility_name} (${c.service_name}) is near the front of the queue. Please head to the centre.`,
            notificationType: 'LEAVE_NOW_REMINDER',
          });
        });
        summary.remindersSent += 1;
      } catch (err) {
        summary.errors += 1;
        logger.error('Failed sending turn reminder', {
          tokenId: c.token_id,
          errorMessage: err instanceof Error ? err.message : 'Unknown error',
        });
      }
    }
  } catch (err) {
    summary.errors += 1;
    logger.error('Turn reminder query failed', {
      errorMessage: err instanceof Error ? err.message : 'Unknown error',
    });
  }

  // 3. Auto-close expired queues from previous IST dates
  try {
    const staleQueuesRes = await runQuery<{ id: string }>(
      `
      SELECT id
      FROM queues
      WHERE status IN ('OPEN', 'PAUSED')
        AND queue_date < $1::date
      LIMIT 100
      `,
      [todayIST]
    );

    for (const q of staleQueuesRes.rows) {
      try {
        await runTx(async (client) => {
          const upd = await client.query<{ id: string }>(
            `
            UPDATE queues
            SET status = 'CLOSED', updated_at = NOW()
            WHERE id = $1 AND status IN ('OPEN', 'PAUSED')
            RETURNING id
            `,
            [q.id]
          );
          if (upd.rows.length > 0) {
            await client.query(
              `
              INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
              VALUES (NULL, 'AUTO_QUEUE_CLOSED', 'QUEUE', $1, $2::jsonb)
              `,
              [q.id, JSON.stringify({ businessDateIST: todayIST })]
            );
            summary.queuesAutoClosed += 1;
          }
        });
      } catch (err) {
        summary.errors += 1;
        logger.error('Failed auto-closing expired queue', {
          queueId: q.id,
          errorMessage: err instanceof Error ? err.message : 'Unknown error',
        });
      }
    }
  } catch (err) {
    summary.errors += 1;
    logger.error('Auto-close query failed', {
      errorMessage: err instanceof Error ? err.message : 'Unknown error',
    });
  }

  logger.info('Scheduled queue jobs completed', { ...summary });
  return summary;
}
