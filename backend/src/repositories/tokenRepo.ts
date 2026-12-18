import type { QueryResult, QueryResultRow } from 'pg';
import { query, withTransaction } from './db.js';
import {
  createInAppNotification,
  notifyFacilityOfficers,
} from './notificationRepo.js';
import type { QueueStatus, TokenStatus } from '../types.js';
import { formatPgDate } from '../utils/date.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../utils/errors.js';

export interface CitizenTokenRecord {
  id: string;
  queueId: string;
  facilityId: string;
  facilityName?: string;
  facilityCity?: string;
  serviceId: string;
  serviceName?: string;
  queueDate?: string;
  queueStatus?: QueueStatus;
  currentTokenNumber?: number;
  citizenUserId: string;
  tokenNumber: number;
  status: TokenStatus;
  bookedAt: string;
  cancelledAt: string | null;
  arrivedAt: string | null;
  servingAt: string | null;
  completedAt: string | null;
}

type SimpleQueryable = {
  query: <T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: readonly unknown[]
  ) => Promise<QueryResult<T>>;
};

interface QueueLockRow {
  id: string;
  service_id: string;
  queue_date: Date | string;
  status: QueueStatus;
  current_token_number: number;
  next_token_number: number;
  facility_id: string;
  service_active: boolean;
  daily_capacity: number;
  approval_status: string;
}

interface TokenRow {
  id: string;
  queue_id: string;
  facility_id: string;
  facility_name?: string;
  facility_city?: string;
  service_id: string;
  service_name?: string;
  queue_date?: Date | string;
  queue_status?: QueueStatus;
  current_token_number?: number;
  citizen_user_id: string;
  token_number: number;
  status: TokenStatus;
  booked_at: Date | string;
  cancelled_at?: Date | string | null;
  arrived_at: Date | string | null;
  serving_at: Date | string | null;
  completed_at: Date | string | null;
}

function toIso(v: Date | string | null | undefined): string | null {
  if (!v) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

function toDateStr(v: Date | string | undefined): string | undefined {
  if (!v) return undefined;
  return formatPgDate(v);
}

function mapCitizenToken(row: TokenRow): CitizenTokenRecord {
  return {
    id: row.id,
    queueId: row.queue_id,
    facilityId: row.facility_id,
    ...(row.facility_name ? { facilityName: row.facility_name } : {}),
    ...(row.facility_city ? { facilityCity: row.facility_city } : {}),
    serviceId: row.service_id,
    ...(row.service_name ? { serviceName: row.service_name } : {}),
    ...(row.queue_date ? { queueDate: toDateStr(row.queue_date) } : {}),
    ...(row.queue_status ? { queueStatus: row.queue_status } : {}),
    ...(row.current_token_number !== undefined
      ? { currentTokenNumber: row.current_token_number }
      : {}),
    citizenUserId: row.citizen_user_id,
    tokenNumber: row.token_number,
    status: row.status,
    bookedAt: toIso(row.booked_at) ?? '',
    cancelledAt: toIso(row.cancelled_at),
    arrivedAt: toIso(row.arrived_at),
    servingAt: toIso(row.serving_at),
    completedAt: toIso(row.completed_at),
  };
}

async function writeTokenAuditLog(
  client: SimpleQueryable,
  actorUserId: string,
  action: 'TOKEN_BOOKED' | 'TOKEN_CANCELLED' | 'TOKEN_REJOINED',
  tokenId: string,
  metadata: Record<string, unknown>
): Promise<void> {
  await client.query(
    `
    INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
    VALUES ($1, $2, 'TOKEN', $3, $4::jsonb)
    `,
    [actorUserId, action, tokenId, JSON.stringify(metadata)]
  );
}

export async function bookTokenInQueue(
  queueId: string,
  citizenUserId: string,
  expectedServiceId?: string,
  txRunner = withTransaction
): Promise<CitizenTokenRecord> {
  return txRunner(async (client) => {
    const queueRes = await client.query<QueueLockRow>(
      `
      SELECT
        q.*,
        s.facility_id,
        s.is_active AS service_active,
        s.daily_capacity,
        f.approval_status
      FROM queues q
      JOIN services s ON s.id = q.service_id
      JOIN facilities f ON f.id = s.facility_id
      WHERE q.id = $1
      LIMIT 1
      FOR UPDATE OF q
      `,
      [queueId]
    );

    if (queueRes.rows.length === 0) {
      throw new NotFoundError('Queue not found');
    }

    const q = queueRes.rows[0];
    if (expectedServiceId && q.service_id !== expectedServiceId) {
      throw new ValidationError('Queue does not belong to the requested service');
    }
    if (q.approval_status !== 'APPROVED') {
      throw new ForbiddenError('Facility is not approved for booking');
    }
    if (!q.service_active) {
      throw new ConflictError('Service is currently inactive');
    }
    if (q.status !== 'OPEN') {
      throw new ConflictError(`Queue is currently ${q.status} and not accepting bookings`);
    }
    if (q.next_token_number > q.daily_capacity) {
      throw new ConflictError('Daily capacity for this queue has been reached');
    }

    const activeCheck = await client.query<{ id: string }>(
      `
      SELECT id FROM tokens
      WHERE queue_id = $1
        AND citizen_user_id = $2
        AND status IN ('BOOKED', 'ARRIVED', 'SERVING')
      LIMIT 1
      `,
      [queueId, citizenUserId]
    );
    if (activeCheck.rows.length > 0) {
      throw new ConflictError('You already have an active token in this queue');
    }

    const allocatedNumber = q.next_token_number;

    await client.query(
      `UPDATE queues SET next_token_number = next_token_number + 1, updated_at = NOW() WHERE id = $1`,
      [queueId]
    );

    try {
      const inserted = await client.query<TokenRow>(
        `
        INSERT INTO tokens (
          queue_id, facility_id, service_id, citizen_user_id, token_number, status
        )
        VALUES ($1, $2, $3, $4, $5, 'BOOKED')
        RETURNING *
        `,
        [queueId, q.facility_id, q.service_id, citizenUserId, allocatedNumber]
      );

      const token = mapCitizenToken(inserted.rows[0]);
      await writeTokenAuditLog(client, citizenUserId, 'TOKEN_BOOKED', token.id, {
        queueId,
        serviceId: q.service_id,
        tokenNumber: allocatedNumber,
      });

      await createInAppNotification(client, {
        userId: citizenUserId,
        title: `Token #${allocatedNumber} Booked`,
        message: `Your queue token #${allocatedNumber} has been booked.`,
        notificationType: 'TOKEN_BOOKED',
      });

      await notifyFacilityOfficers(client, q.facility_id, {
        title: `New Token #${allocatedNumber} Booked`,
        message: `A citizen booked token #${allocatedNumber} in your queue.`,
        notificationType: 'NEW_TOKEN_BOOKED',
      });

      return token;
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code === '23505') {
        throw new ConflictError('Duplicate active booking or token conflict occurred');
      }
      throw err;
    }
  });
}

export async function listCitizenTokens(
  citizenUserId: string
): Promise<CitizenTokenRecord[]> {
  const res = await query<TokenRow>(
    `
    SELECT
      t.*,
      f.name AS facility_name,
      f.city AS facility_city,
      s.name AS service_name,
      q.queue_date,
      q.status AS queue_status,
      q.current_token_number
    FROM tokens t
    JOIN facilities f ON f.id = t.facility_id
    JOIN services s ON s.id = t.service_id
    JOIN queues q ON q.id = t.queue_id
    WHERE t.citizen_user_id = $1
    ORDER BY t.booked_at DESC
    `,
    [citizenUserId]
  );

  return res.rows.map(mapCitizenToken);
}

export async function getCitizenTokenById(
  tokenId: string,
  citizenUserId: string
): Promise<CitizenTokenRecord> {
  const res = await query<TokenRow>(
    `
    SELECT
      t.*,
      f.name AS facility_name,
      f.city AS facility_city,
      s.name AS service_name,
      q.queue_date,
      q.status AS queue_status,
      q.current_token_number
    FROM tokens t
    JOIN facilities f ON f.id = t.facility_id
    JOIN services s ON s.id = t.service_id
    JOIN queues q ON q.id = t.queue_id
    WHERE t.id = $1
    LIMIT 1
    `,
    [tokenId]
  );

  if (res.rows.length === 0) {
    throw new NotFoundError('Token not found');
  }

  const row = res.rows[0];
  if (row.citizen_user_id !== citizenUserId) {
    throw new ForbiddenError('You are not authorized to access this token');
  }

  return mapCitizenToken(row);
}

export async function cancelCitizenToken(
  tokenId: string,
  citizenUserId: string,
  txRunner = withTransaction
): Promise<CitizenTokenRecord> {
  return txRunner(async (client) => {
    const existing = await client.query<TokenRow>(
      'SELECT * FROM tokens WHERE id = $1 FOR UPDATE',
      [tokenId]
    );

    if (existing.rows.length === 0) {
      throw new NotFoundError('Token not found');
    }

    const token = existing.rows[0];
    if (token.citizen_user_id !== citizenUserId) {
      throw new ForbiddenError('You are not authorized to cancel this token');
    }

    if (token.status !== 'BOOKED') {
      throw new ConflictError(`Cannot cancel token with status ${token.status}`);
    }

    const updated = await client.query<TokenRow>(
      `
      UPDATE tokens
      SET status = 'CANCELLED', cancelled_at = NOW(), updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [tokenId]
    );

    await writeTokenAuditLog(client, citizenUserId, 'TOKEN_CANCELLED', tokenId, {
      queueId: token.queue_id,
      tokenNumber: token.token_number,
    });

    await createInAppNotification(client, {
      userId: citizenUserId,
      title: `Token #${token.token_number} Cancelled`,
      message: `Your token #${token.token_number} has been cancelled.`,
      notificationType: 'TOKEN_CANCELLED',
    });

    await notifyFacilityOfficers(client, token.facility_id, {
      title: `Token #${token.token_number} Cancelled`,
      message: `Token #${token.token_number} was cancelled by the citizen.`,
      notificationType: 'TOKEN_CANCELLED_BY_CITIZEN',
    });

    return mapCitizenToken(updated.rows[0]);
  });
}

export async function rejoinNoShowToken(
  tokenId: string,
  citizenUserId: string,
  txRunner = withTransaction
): Promise<CitizenTokenRecord> {
  return txRunner(async (client) => {
    const existing = await client.query<TokenRow & { rejoin_count?: number }>(
      `SELECT * FROM tokens WHERE id = $1 FOR UPDATE`,
      [tokenId]
    );

    if (existing.rows.length === 0) {
      throw new NotFoundError('Token not found');
    }

    const token = existing.rows[0];
    if (token.citizen_user_id !== citizenUserId) {
      throw new ForbiddenError('You are not authorized to rejoin this token');
    }

    if (token.status !== 'NO_SHOW') {
      throw new ConflictError(`Only NO_SHOW tokens can rejoin (current status: ${token.status})`);
    }

    if ((token.rejoin_count ?? 0) >= 1) {
      throw new ConflictError('This token has already rejoined the queue once');
    }

    const queueRes = await client.query<{
      id: string;
      status: QueueStatus;
      current_token_number: number;
      daily_capacity: number;
    }>(
      `
      SELECT q.id, q.status, q.current_token_number, s.daily_capacity
      FROM queues q
      JOIN services s ON s.id = q.service_id
      WHERE q.id = $1
      FOR UPDATE
      `,
      [token.queue_id]
    );

    if (queueRes.rows.length === 0) {
      throw new NotFoundError('Queue not found');
    }

    const queue = queueRes.rows[0];
    if (queue.status !== 'OPEN') {
      throw new ConflictError(`Cannot rejoin while queue is ${queue.status}`);
    }

    // Prevent duplicate active token in the same queue
    const dupRes = await client.query<{ id: string }>(
      `
      SELECT id FROM tokens
      WHERE queue_id = $1
        AND citizen_user_id = $2
        AND status IN ('BOOKED', 'ARRIVED', 'SERVING')
      LIMIT 1
      `,
      [token.queue_id, citizenUserId]
    );
    if (dupRes.rows.length > 0) {
      throw new ConflictError('You already have an active token in this queue');
    }

    const countRes = await client.query<{ active_count: string }>(
      `
      SELECT COUNT(*)::text AS active_count
      FROM tokens
      WHERE queue_id = $1 AND status IN ('BOOKED', 'ARRIVED', 'SERVING', 'COMPLETED')
      `,
      [token.queue_id]
    );
    const activeCount = Number(countRes.rows[0]?.active_count ?? 0);
    if (activeCount >= queue.daily_capacity) {
      throw new ConflictError('Daily queue capacity has been reached');
    }

    // Place behind the next 2 waiting people where possible
    const waitingRes = await client.query<{ pos: string | number }>(
      `
      SELECT COALESCE(queue_position, token_number) AS pos
      FROM tokens
      WHERE queue_id = $1 AND status IN ('BOOKED', 'ARRIVED')
      ORDER BY COALESCE(queue_position, token_number) ASC, token_number ASC
      FOR UPDATE
      `,
      [token.queue_id]
    );

    const positions = waitingRes.rows.map((r) => Number(r.pos));
    let newPosition: number;
    if (positions.length > 2) {
      newPosition = Number(((positions[1] + positions[2]) / 2).toFixed(4));
    } else if (positions.length === 2) {
      newPosition = positions[1] + 1;
    } else if (positions.length === 1) {
      newPosition = positions[0] + 1;
    } else {
      newPosition = Math.max(queue.current_token_number + 1, token.token_number);
    }

    const updated = await client.query<TokenRow>(
      `
      UPDATE tokens
      SET status = 'BOOKED',
          queue_position = $2,
          rejoin_count = rejoin_count + 1,
          rejoined_at = NOW(),
          arrived_at = NULL,
          serving_at = NULL,
          grace_expires_at = NULL,
          updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [tokenId, newPosition]
    );

    await writeTokenAuditLog(client, citizenUserId, 'TOKEN_REJOINED', tokenId, {
      queueId: token.queue_id,
      tokenNumber: token.token_number,
      newPosition,
      waitingCount: positions.length,
    });

    const placedBehind = Math.min(2, positions.length);
    await createInAppNotification(client, {
      userId: citizenUserId,
      title: `Token #${token.token_number} Rejoined Queue`,
      message: `Your no-show token #${token.token_number} rejoined behind ${placedBehind} waiting ${placedBehind === 1 ? 'person' : 'people'}.`,
      notificationType: 'TOKEN_REJOINED',
    });

    return mapCitizenToken(updated.rows[0]);
  });
}
