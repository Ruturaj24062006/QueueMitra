import type { QueryResult, QueryResultRow } from 'pg';
import { query, withTransaction } from './db.js';
import {
  createInAppNotification,
  notifyActiveQueueCitizens,
} from './notificationRepo.js';
import type { QueueStatus, TokenStatus } from '../types.js';
import {
  startTokenGracePeriod,
  type GraceWeatherHint,
} from '../services/graceTimer.js';
import { formatPgDate, getBusinessDateIST } from '../utils/date.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../utils/errors.js';

export interface QueueRecord {
  id: string;
  serviceId: string;
  queueDate: string;
  status: QueueStatus;
  currentTokenNumber: number;
  nextTokenNumber: number;
  delayMinutes?: number;
  createdAt: string;
  updatedAt: string;
}

export interface TokenRecord {
  id: string;
  queueId: string;
  facilityId: string;
  serviceId: string;
  citizenUserId: string | null;
  citizenName?: string;
  isWalkIn?: boolean;
  walkInPhone?: string | null;
  tokenNumber: number;
  queuePosition?: number;
  status: TokenStatus;
  bookedAt: string;
  estimatedStartAt: string | null;
  estimatedEndAt: string | null;
  arrivedAt: string | null;
  servingAt: string | null;
  completedAt: string | null;
}

export interface QueueDashboardSummary {
  status: QueueStatus;
  totalTokens: number;
  completedTokens: number;
  waitingTokens: number;
  currentlyServingToken: TokenRecord | null;
  noShowCount: number;
  cancelledCount: number;
  currentTokenNumber: number;
  nextEligibleToken: TokenRecord | null;
}

export interface QueueDashboardData {
  queue: QueueRecord | null;
  summary: QueueDashboardSummary | null;
}

type SimpleQueryable = {
  query: <T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: readonly unknown[]
  ) => Promise<QueryResult<T>>;
};

interface QueueRow {
  id: string;
  service_id: string;
  queue_date: Date | string;
  status: QueueStatus;
  current_token_number: number;
  next_token_number: number;
  delay_minutes?: number;
  created_at: Date | string;
  updated_at: Date | string;
}

interface TokenRow {
  id: string;
  queue_id: string;
  facility_id: string;
  service_id: string;
  citizen_user_id: string | null;
  citizen_name?: string;
  token_number: number;
  status: TokenStatus;
  booked_at: Date | string;
  estimated_start_at: Date | string | null;
  estimated_end_at: Date | string | null;
  arrived_at: Date | string | null;
  serving_at: Date | string | null;
  completed_at: Date | string | null;
}

interface ServiceAuthRow {
  service_id: string;
  service_active: boolean;
  facility_id: string;
  approval_status: string;
  created_by: string;
  is_assigned: boolean;
}

function toIso(v: Date | string | null | undefined): string | null {
  if (!v) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

function toDateStr(v: Date | string): string {
  return formatPgDate(v);
}

function mapQueueRow(row: QueueRow): QueueRecord {
  return {
    id: row.id,
    serviceId: row.service_id,
    queueDate: toDateStr(row.queue_date),
    status: row.status,
    currentTokenNumber: row.current_token_number,
    nextTokenNumber: row.next_token_number,
    ...(row.delay_minutes !== undefined ? { delayMinutes: row.delay_minutes } : {}),
    createdAt: toIso(row.created_at) ?? '',
    updatedAt: toIso(row.updated_at) ?? '',
  };
}

function mapTokenRow(
  row: TokenRow & {
    queue_position?: string | number | null;
    is_walk_in?: boolean;
    walk_in_name?: string | null;
    walk_in_phone?: string | null;
  }
): TokenRecord {
  const displayName = row.citizen_name ?? row.walk_in_name ?? undefined;
  return {
    id: row.id,
    queueId: row.queue_id,
    facilityId: row.facility_id,
    serviceId: row.service_id,
    citizenUserId: row.citizen_user_id,
    ...(displayName ? { citizenName: displayName } : {}),
    ...(row.is_walk_in ? { isWalkIn: true } : {}),
    ...(row.walk_in_phone ? { walkInPhone: row.walk_in_phone } : {}),
    tokenNumber: row.token_number,
    ...(row.queue_position !== undefined && row.queue_position !== null
      ? { queuePosition: Number(row.queue_position) }
      : {}),
    status: row.status,
    bookedAt: toIso(row.booked_at) ?? '',
    estimatedStartAt: toIso(row.estimated_start_at),
    estimatedEndAt: toIso(row.estimated_end_at),
    arrivedAt: toIso(row.arrived_at),
    servingAt: toIso(row.serving_at),
    completedAt: toIso(row.completed_at),
  };
}

async function assertAuthorizedService(
  client: SimpleQueryable,
  serviceId: string,
  officerUserId: string
): Promise<ServiceAuthRow> {
  const res = await client.query<ServiceAuthRow>(
    `
    SELECT
      s.id AS service_id,
      s.is_active AS service_active,
      f.id AS facility_id,
      f.approval_status,
      f.created_by,
      EXISTS (
        SELECT 1 FROM facility_officers fo
        WHERE fo.facility_id = f.id
          AND fo.officer_user_id = $2
          AND fo.status = 'ACTIVE'
      ) AS is_assigned
    FROM services s
    JOIN facilities f ON f.id = s.facility_id
    WHERE s.id = $1
    LIMIT 1
    `,
    [serviceId, officerUserId]
  );

  if (res.rows.length === 0) {
    throw new NotFoundError('Service not found');
  }

  const row = res.rows[0];
  if (row.created_by !== officerUserId && !row.is_assigned) {
    throw new ForbiddenError('You are not authorized to manage queues for this facility');
  }
  if (row.approval_status !== 'APPROVED') {
    throw new ForbiddenError('Facility must be approved before managing queues');
  }

  return row;
}

async function assertAuthorizedQueue(
  client: SimpleQueryable,
  queueId: string,
  officerUserId: string,
  lockRow = false
): Promise<QueueRow> {
  const lockClause = lockRow ? 'FOR UPDATE OF q' : '';
  const res = await client.query<
    QueueRow & { approval_status: string; created_by: string; is_assigned: boolean }
  >(
    `
    SELECT
      q.*,
      f.approval_status,
      f.created_by,
      EXISTS (
        SELECT 1 FROM facility_officers fo
        WHERE fo.facility_id = f.id
          AND fo.officer_user_id = $2
          AND fo.status = 'ACTIVE'
      ) AS is_assigned
    FROM queues q
    JOIN services s ON s.id = q.service_id
    JOIN facilities f ON f.id = s.facility_id
    WHERE q.id = $1
    LIMIT 1
    ${lockClause}
    `,
    [queueId, officerUserId]
  );

  if (res.rows.length === 0) {
    throw new NotFoundError('Queue not found');
  }

  const row = res.rows[0];
  if (row.created_by !== officerUserId && !row.is_assigned) {
    throw new ForbiddenError('You are not authorized to operate this queue');
  }
  if (row.approval_status !== 'APPROVED') {
    throw new ForbiddenError('Facility must be approved before operating queues');
  }

  return row;
}

async function writeQueueAuditLog(
  client: SimpleQueryable,
  actorUserId: string,
  action: string,
  entityType: 'QUEUE' | 'TOKEN',
  entityId: string,
  metadata: Record<string, unknown>
): Promise<void> {
  await client.query(
    `
    INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
    VALUES ($1, $2, $3, $4, $5::jsonb)
    `,
    [actorUserId, action, entityType, entityId, JSON.stringify(metadata)]
  );
}

export async function openTodayQueue(
  serviceId: string,
  officerUserId: string,
  txRunner = withTransaction
): Promise<QueueRecord> {
  const businessDate = getBusinessDateIST();

  return txRunner(async (client) => {
    const svc = await assertAuthorizedService(client, serviceId, officerUserId);
    if (!svc.service_active) {
      throw new ConflictError('Cannot open a queue for an inactive service');
    }

    const existing = await client.query<QueueRow>(
      'SELECT * FROM queues WHERE service_id = $1 AND queue_date = $2::date FOR UPDATE',
      [serviceId, businessDate]
    );

    if (existing.rows.length > 0) {
      const q = existing.rows[0];
      if (q.status === 'CLOSED') {
        throw new ConflictError("Today's queue is closed and cannot be reopened");
      }
      return mapQueueRow(q);
    }

    const inserted = await client.query<QueueRow>(
      `
      INSERT INTO queues (service_id, queue_date, status, current_token_number, next_token_number)
      VALUES ($1, $2::date, 'OPEN', 0, 1)
      RETURNING *
      `,
      [serviceId, businessDate]
    );

    const queue = mapQueueRow(inserted.rows[0]);
    if (svc.facility_id) {
      await client.query(
        `UPDATE facilities SET operating_status = 'OPEN', updated_at = NOW() WHERE id = $1 AND operating_status <> 'OPEN'`,
        [svc.facility_id]
      );
    }
    await writeQueueAuditLog(client, officerUserId, 'QUEUE_OPENED', 'QUEUE', queue.id, {
      serviceId,
      queueDate: businessDate,
    });

    return queue;
  });
}

export async function getTodayQueueDashboard(
  serviceId: string,
  officerUserId: string
): Promise<QueueDashboardData> {
  await assertAuthorizedService({ query }, serviceId, officerUserId);
  const businessDate = getBusinessDateIST();

  const queueRes = await query<QueueRow>(
    'SELECT * FROM queues WHERE service_id = $1 AND queue_date = $2::date LIMIT 1',
    [serviceId, businessDate]
  );

  if (queueRes.rows.length === 0) {
    return { queue: null, summary: null };
  }

  const queue = mapQueueRow(queueRes.rows[0]);
  const tokensRes = await query<TokenRow>(
    `
    SELECT t.*, u.full_name AS citizen_name
    FROM tokens t
    LEFT JOIN users u ON u.id = t.citizen_user_id
    WHERE t.queue_id = $1
    ORDER BY COALESCE(t.queue_position, t.token_number) ASC, t.token_number ASC
    `,
    [queue.id]
  );

  const tokens = tokensRes.rows.map(mapTokenRow);
  const currentlyServingToken = tokens.find((t) => t.status === 'SERVING') ?? null;
  const waitingList = tokens.filter((t) => t.status === 'ARRIVED' || t.status === 'BOOKED');
  const nextEligibleToken = waitingList[0] ?? null;

  return {
    queue,
    summary: {
      status: queue.status,
      totalTokens: tokens.length,
      completedTokens: tokens.filter((t) => t.status === 'COMPLETED').length,
      waitingTokens: waitingList.length,
      currentlyServingToken,
      noShowCount: tokens.filter((t) => t.status === 'NO_SHOW').length,
      cancelledCount: tokens.filter((t) => t.status === 'CANCELLED').length,
      currentTokenNumber: queue.currentTokenNumber,
      nextEligibleToken,
    },
  };
}

export async function pauseQueue(
  queueId: string,
  officerUserId: string,
  txRunner = withTransaction
): Promise<QueueRecord> {
  return txRunner(async (client) => {
    const queue = await assertAuthorizedQueue(client, queueId, officerUserId, true);
    if (queue.status === 'CLOSED') {
      throw new ConflictError('Cannot pause a closed queue');
    }
    if (queue.status === 'PAUSED') {
      return mapQueueRow(queue);
    }

    const updated = await client.query<QueueRow>(
      `UPDATE queues SET status = 'PAUSED', updated_at = NOW() WHERE id = $1 RETURNING *`,
      [queueId]
    );

    await writeQueueAuditLog(client, officerUserId, 'QUEUE_PAUSED', 'QUEUE', queueId, {});
    await notifyActiveQueueCitizens(client, queueId, {
      title: 'Queue Temporarily Paused',
      message: 'Your active queue has been paused by the counter officer.',
      notificationType: 'QUEUE_PAUSED',
    });
    return mapQueueRow(updated.rows[0]);
  });
}

export async function resumeQueue(
  queueId: string,
  officerUserId: string,
  txRunner = withTransaction
): Promise<QueueRecord> {
  return txRunner(async (client) => {
    const queue = await assertAuthorizedQueue(client, queueId, officerUserId, true);
    if (queue.status === 'CLOSED') {
      throw new ConflictError('Closed queues cannot be resumed');
    }
    if (queue.status === 'OPEN') {
      return mapQueueRow(queue);
    }

    const updated = await client.query<QueueRow>(
      `UPDATE queues SET status = 'OPEN', updated_at = NOW() WHERE id = $1 RETURNING *`,
      [queueId]
    );

    await client.query(
      `UPDATE facilities SET operating_status = 'OPEN', updated_at = NOW()
       WHERE id = (SELECT facility_id FROM services WHERE id = $1) AND operating_status <> 'OPEN'`,
      [queue.service_id]
    );

    await writeQueueAuditLog(client, officerUserId, 'QUEUE_RESUMED', 'QUEUE', queueId, {});
    return mapQueueRow(updated.rows[0]);
  });
}

export async function closeQueue(
  queueId: string,
  officerUserId: string,
  txRunner = withTransaction
): Promise<QueueRecord> {
  return txRunner(async (client) => {
    const queue = await assertAuthorizedQueue(client, queueId, officerUserId, true);
    if (queue.status === 'CLOSED') {
      return mapQueueRow(queue);
    }

    const updated = await client.query<QueueRow>(
      `UPDATE queues SET status = 'CLOSED', updated_at = NOW() WHERE id = $1 RETURNING *`,
      [queueId]
    );

    await writeQueueAuditLog(client, officerUserId, 'QUEUE_CLOSED', 'QUEUE', queueId, {});
    await notifyActiveQueueCitizens(client, queueId, {
      title: 'Queue Closed for Today',
      message: 'Your active queue has been closed for today.',
      notificationType: 'QUEUE_CLOSED',
    });
    return mapQueueRow(updated.rows[0]);
  });
}

export async function listQueueTokens(
  queueId: string,
  officerUserId: string
): Promise<TokenRecord[]> {
  await assertAuthorizedQueue({ query }, queueId, officerUserId, false);

  const res = await query<TokenRow>(
    `
    SELECT t.*, u.full_name AS citizen_name
    FROM tokens t
    LEFT JOIN users u ON u.id = t.citizen_user_id
    WHERE t.queue_id = $1
    ORDER BY COALESCE(t.queue_position, t.token_number) ASC, t.token_number ASC
    `,
    [queueId]
  );

  return res.rows.map(mapTokenRow);
}

export async function callNextToken(
  queueId: string,
  officerUserId: string,
  txRunner = withTransaction,
  weatherHint?: GraceWeatherHint | null
): Promise<{ calledToken: TokenRecord | null }> {
  return txRunner(async (client) => {
    const queue = await assertAuthorizedQueue(client, queueId, officerUserId, true);
    if (queue.status !== 'OPEN') {
      throw new ConflictError(`Cannot call next token while queue is ${queue.status}`);
    }

    const servingCheck = await client.query<{ id: string }>(
      `SELECT id FROM tokens WHERE queue_id = $1 AND status = 'SERVING' FOR UPDATE`,
      [queueId]
    );
    if (servingCheck.rows.length > 0) {
      throw new ConflictError('A token is already being served in this queue');
    }

    const nextRes = await client.query<TokenRow>(
      `
      SELECT * FROM tokens
      WHERE queue_id = $1 AND status IN ('ARRIVED', 'BOOKED')
      ORDER BY COALESCE(queue_position, token_number) ASC, token_number ASC
      LIMIT 1
      FOR UPDATE
      `,
      [queueId]
    );

    if (nextRes.rows.length === 0) {
      return { calledToken: null };
    }

    const nextToken = nextRes.rows[0];
    const updatedTokenRes = await client.query<TokenRow>(
      `
      UPDATE tokens
      SET status = 'SERVING',
          arrived_at = COALESCE(arrived_at, NOW()),
          serving_at = NOW(),
          updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [nextToken.id]
    );

    await client.query(
      `UPDATE queues SET current_token_number = $2, updated_at = NOW() WHERE id = $1`,
      [queueId, nextToken.token_number]
    );

    await writeQueueAuditLog(client, officerUserId, 'TOKEN_CALLED', 'TOKEN', nextToken.id, {
      queueId,
      tokenNumber: nextToken.token_number,
    });

    if (nextToken.citizen_user_id) {
      await createInAppNotification(client, {
        userId: nextToken.citizen_user_id,
        title: `Token #${nextToken.token_number} Called`,
        message: `Please proceed to the counter—token #${nextToken.token_number} is now being served.`,
        notificationType: 'TOKEN_CALLED',
      });
    }

    // Initialize the no-show grace period once for the next waiting BOOKED token (never on SERVING tokens)
    const upcomingRes = await client.query<{ id: string }>(
      `
      SELECT id FROM tokens
      WHERE queue_id = $1 AND status = 'BOOKED' AND grace_expires_at IS NULL
      ORDER BY COALESCE(queue_position, token_number) ASC, token_number ASC
      LIMIT 1
      FOR UPDATE
      `,
      [queueId]
    );
    if (upcomingRes.rows.length > 0) {
      await startTokenGracePeriod(client, {
        tokenId: upcomingRes.rows[0].id,
        weather: weatherHint,
      });
    }

    return { calledToken: mapTokenRow(updatedTokenRes.rows[0]) };
  });
}

export async function markTokenArrived(
  queueId: string,
  tokenId: string,
  officerUserId: string,
  txRunner = withTransaction
): Promise<TokenRecord> {
  return txRunner(async (client) => {
    await assertAuthorizedQueue(client, queueId, officerUserId, false);

    const tokenRes = await client.query<TokenRow>(
      'SELECT * FROM tokens WHERE id = $1 AND queue_id = $2 FOR UPDATE',
      [tokenId, queueId]
    );
    if (tokenRes.rows.length === 0) {
      throw new NotFoundError('Token not found in this queue');
    }

    const token = tokenRes.rows[0];
    if (token.status !== 'BOOKED') {
      throw new ConflictError(`Cannot mark token as ARRIVED from status ${token.status}`);
    }

    const updated = await client.query<TokenRow>(
      `
      UPDATE tokens
      SET status = 'ARRIVED', arrived_at = COALESCE(arrived_at, NOW()), updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [tokenId]
    );

    await writeQueueAuditLog(client, officerUserId, 'TOKEN_ARRIVED', 'TOKEN', tokenId, {
      queueId,
      tokenNumber: token.token_number,
    });

    if (token.citizen_user_id) {
      await createInAppNotification(client, {
        userId: token.citizen_user_id,
        title: `Arrival Confirmed (#${token.token_number})`,
        message: `Your arrival for token #${token.token_number} has been recorded.`,
        notificationType: 'TOKEN_ARRIVED',
      });
    }

    return mapTokenRow(updated.rows[0]);
  });
}

export async function startTokenService(
  queueId: string,
  tokenId: string,
  officerUserId: string,
  txRunner = withTransaction
): Promise<TokenRecord> {
  return txRunner(async (client) => {
    const queue = await assertAuthorizedQueue(client, queueId, officerUserId, true);
    if (queue.status !== 'OPEN') {
      throw new ConflictError(`Cannot start service while queue is ${queue.status}`);
    }

    const servingCheck = await client.query<{ id: string }>(
      `SELECT id FROM tokens WHERE queue_id = $1 AND status = 'SERVING' FOR UPDATE`,
      [queueId]
    );
    if (servingCheck.rows.length > 0) {
      throw new ConflictError('Only one token may be SERVING per queue at a time');
    }

    const tokenRes = await client.query<TokenRow>(
      'SELECT * FROM tokens WHERE id = $1 AND queue_id = $2 FOR UPDATE',
      [tokenId, queueId]
    );
    if (tokenRes.rows.length === 0) {
      throw new NotFoundError('Token not found in this queue');
    }

    const token = tokenRes.rows[0];
    if (token.status !== 'BOOKED' && token.status !== 'ARRIVED') {
      throw new ConflictError(`Cannot start serving token from status ${token.status}`);
    }

    const updated = await client.query<TokenRow>(
      `
      UPDATE tokens
      SET status = 'SERVING',
          arrived_at = COALESCE(arrived_at, NOW()),
          serving_at = NOW(),
          updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [tokenId]
    );

    await client.query(
      `UPDATE queues SET current_token_number = $2, updated_at = NOW() WHERE id = $1`,
      [queueId, token.token_number]
    );

    await writeQueueAuditLog(client, officerUserId, 'TOKEN_SERVING_STARTED', 'TOKEN', tokenId, {
      queueId,
      tokenNumber: token.token_number,
    });

    if (token.citizen_user_id) {
      await createInAppNotification(client, {
        userId: token.citizen_user_id,
        title: `Service Started (#${token.token_number})`,
        message: `Service has started for your token #${token.token_number}.`,
        notificationType: 'SERVICE_STARTED',
      });
    }

    return mapTokenRow(updated.rows[0]);
  });
}

export async function completeTokenService(
  queueId: string,
  tokenId: string,
  officerUserId: string,
  txRunner = withTransaction
): Promise<TokenRecord> {
  return txRunner(async (client) => {
    await assertAuthorizedQueue(client, queueId, officerUserId, false);

    const tokenRes = await client.query<TokenRow>(
      'SELECT * FROM tokens WHERE id = $1 AND queue_id = $2 FOR UPDATE',
      [tokenId, queueId]
    );
    if (tokenRes.rows.length === 0) {
      throw new NotFoundError('Token not found in this queue');
    }

    const token = tokenRes.rows[0];
    if (token.status !== 'SERVING') {
      throw new ConflictError(`Cannot complete token from status ${token.status}`);
    }

    const updated = await client.query<TokenRow>(
      `
      UPDATE tokens
      SET status = 'COMPLETED', completed_at = NOW(), updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [tokenId]
    );

    await writeQueueAuditLog(client, officerUserId, 'TOKEN_COMPLETED', 'TOKEN', tokenId, {
      queueId,
      tokenNumber: token.token_number,
    });

    if (token.citizen_user_id) {
      await createInAppNotification(client, {
        userId: token.citizen_user_id,
        title: `Service Completed (#${token.token_number})`,
        message: `Your service for token #${token.token_number} is complete.`,
        notificationType: 'SERVICE_COMPLETED',
      });
    }

    return mapTokenRow(updated.rows[0]);
  });
}

export async function markTokenNoShow(
  queueId: string,
  tokenId: string,
  officerUserId: string,
  txRunner = withTransaction
): Promise<TokenRecord> {
  return txRunner(async (client) => {
    await assertAuthorizedQueue(client, queueId, officerUserId, false);

    const tokenRes = await client.query<TokenRow>(
      'SELECT * FROM tokens WHERE id = $1 AND queue_id = $2 FOR UPDATE',
      [tokenId, queueId]
    );
    if (tokenRes.rows.length === 0) {
      throw new NotFoundError('Token not found in this queue');
    }

    const token = tokenRes.rows[0];
    if (
      token.status !== 'BOOKED' &&
      token.status !== 'ARRIVED' &&
      token.status !== 'SERVING'
    ) {
      throw new ConflictError(`Cannot mark token as NO_SHOW from status ${token.status}`);
    }

    const updated = await client.query<TokenRow>(
      `
      UPDATE tokens
      SET status = 'NO_SHOW', updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [tokenId]
    );

    await writeQueueAuditLog(client, officerUserId, 'TOKEN_NO_SHOW', 'TOKEN', tokenId, {
      queueId,
      tokenNumber: token.token_number,
    });

    if (token.citizen_user_id) {
      await createInAppNotification(client, {
        userId: token.citizen_user_id,
        title: `Token #${token.token_number} Marked No-Show`,
        message: `Token #${token.token_number} was marked as no-show by the officer.`,
        notificationType: 'TOKEN_NO_SHOW',
      });
    }

    return mapTokenRow(updated.rows[0]);
  });
}

export async function setQueueDelay(
  queueId: string,
  officerUserId: string,
  delayMinutes: number,
  txRunner = withTransaction
): Promise<QueueRecord> {
  return txRunner(async (client) => {
    const queue = await assertAuthorizedQueue(client, queueId, officerUserId, true);
    if (queue.status === 'CLOSED') {
      throw new ConflictError('Cannot add delay to a closed queue');
    }

    const updated = await client.query<QueueRow>(
      `
      UPDATE queues
      SET delay_minutes = $2, updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [queueId, delayMinutes]
    );

    await writeQueueAuditLog(client, officerUserId, 'QUEUE_DELAY_UPDATED', 'QUEUE', queueId, {
      delayMinutes,
    });

    await notifyActiveQueueCitizens(client, queueId, {
      title: delayMinutes > 0 ? `Queue Delayed (+${delayMinutes} min)` : 'Queue Delay Cleared',
      message:
        delayMinutes > 0
          ? `The officer added a ${delayMinutes}-minute delay to today's queue. Check your updated ETA.`
          : `The temporary delay on today's queue has been cleared.`,
      notificationType: 'QUEUE_DELAYED',
    });

    return mapQueueRow(updated.rows[0]);
  });
}

export async function createWalkInToken(
  queueId: string,
  officerUserId: string,
  input: { citizenName?: string; phone?: string },
  txRunner = withTransaction
): Promise<TokenRecord> {
  return txRunner(async (client) => {
    const queue = await assertAuthorizedQueue(client, queueId, officerUserId, true);
    if (queue.status !== 'OPEN') {
      throw new ConflictError(`Queue is currently ${queue.status} and not accepting walk-in tokens`);
    }

    const svcRes = await client.query<{
      facility_id: string;
      service_id: string;
      daily_capacity: number;
      service_active: boolean;
      approval_status: string;
    }>(
      `
      SELECT
        s.facility_id,
        s.id AS service_id,
        s.daily_capacity,
        s.is_active AS service_active,
        f.approval_status
      FROM services s
      JOIN facilities f ON f.id = s.facility_id
      WHERE s.id = $1
      LIMIT 1
      `,
      [queue.service_id]
    );

    if (svcRes.rows.length === 0) {
      throw new NotFoundError('Service not found');
    }
    const svc = svcRes.rows[0];
    if (svc.approval_status !== 'APPROVED' || !svc.service_active) {
      throw new ConflictError('Service or facility is not active for walk-in tokens');
    }

    const countRes = await client.query<{ active_count: string }>(
      `
      SELECT COUNT(*)::text AS active_count
      FROM tokens
      WHERE queue_id = $1 AND status IN ('BOOKED', 'ARRIVED', 'SERVING', 'COMPLETED')
      `,
      [queueId]
    );
    const activeCount = Number(countRes.rows[0]?.active_count ?? 0);
    if (activeCount >= svc.daily_capacity) {
      throw new ConflictError('Daily queue capacity has been reached');
    }

    const allocatedNumber = queue.next_token_number;
    await client.query(
      `UPDATE queues SET next_token_number = next_token_number + 1, updated_at = NOW() WHERE id = $1`,
      [queueId]
    );

    const walkInName = input.citizenName?.trim() || `Walk-in Citizen #${allocatedNumber}`;
    const walkInPhone = input.phone?.trim() || null;

    const insertRes = await client.query<TokenRow>(
      `
      INSERT INTO tokens (
        queue_id, facility_id, service_id, citizen_user_id,
        token_number, queue_position, status, is_walk_in, walk_in_name, walk_in_phone
      )
      VALUES ($1, $2, $3, NULL, $4, $4, 'BOOKED', TRUE, $5, $6)
      RETURNING *
      `,
      [queueId, svc.facility_id, svc.service_id, allocatedNumber, walkInName, walkInPhone]
    );

    const created = insertRes.rows[0];
    await writeQueueAuditLog(client, officerUserId, 'WALK_IN_TOKEN_ISSUED', 'TOKEN', created.id, {
      queueId,
      tokenNumber: allocatedNumber,
      walkInName,
    });

    return mapTokenRow(created);
  });
}
