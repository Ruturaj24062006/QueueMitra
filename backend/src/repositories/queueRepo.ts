import type { QueryResult, QueryResultRow } from 'pg';
import { query, withTransaction } from './db.js';
import {
  createInAppNotification,
  notifyActiveQueueCitizens,
} from './notificationRepo.js';
import type { QueueStatus, TokenStatus } from '../types.js';
import { getBusinessDateIST } from '../utils/date.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../utils/errors.js';

export interface QueueRecord {
  id: string;
  serviceId: string;
  queueDate: string;
  status: QueueStatus;
  currentTokenNumber: number;
  nextTokenNumber: number;
  createdAt: string;
  updatedAt: string;
}

export interface TokenRecord {
  id: string;
  queueId: string;
  facilityId: string;
  serviceId: string;
  citizenUserId: string;
  citizenName?: string;
  tokenNumber: number;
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
  created_at: Date | string;
  updated_at: Date | string;
}

interface TokenRow {
  id: string;
  queue_id: string;
  facility_id: string;
  service_id: string;
  citizen_user_id: string;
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
  if (v instanceof Date) {
    return v.toISOString().slice(0, 10);
  }
  return String(v).slice(0, 10);
}

function mapQueueRow(row: QueueRow): QueueRecord {
  return {
    id: row.id,
    serviceId: row.service_id,
    queueDate: toDateStr(row.queue_date),
    status: row.status,
    currentTokenNumber: row.current_token_number,
    nextTokenNumber: row.next_token_number,
    createdAt: toIso(row.created_at) ?? '',
    updatedAt: toIso(row.updated_at) ?? '',
  };
}

function mapTokenRow(row: TokenRow): TokenRecord {
  return {
    id: row.id,
    queueId: row.queue_id,
    facilityId: row.facility_id,
    serviceId: row.service_id,
    citizenUserId: row.citizen_user_id,
    ...(row.citizen_name ? { citizenName: row.citizen_name } : {}),
    tokenNumber: row.token_number,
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
    ORDER BY t.token_number ASC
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
    ORDER BY t.token_number ASC
    `,
    [queueId]
  );

  return res.rows.map(mapTokenRow);
}

export async function callNextToken(
  queueId: string,
  officerUserId: string,
  txRunner = withTransaction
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
      ORDER BY token_number ASC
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

    await createInAppNotification(client, {
      userId: nextToken.citizen_user_id,
      title: `Token #${nextToken.token_number} Called`,
      message: `Please proceed to the counter—token #${nextToken.token_number} is now being served.`,
      notificationType: 'TOKEN_CALLED',
    });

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

    await createInAppNotification(client, {
      userId: token.citizen_user_id,
      title: `Arrival Confirmed (#${token.token_number})`,
      message: `Your arrival for token #${token.token_number} has been recorded.`,
      notificationType: 'TOKEN_ARRIVED',
    });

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

    await createInAppNotification(client, {
      userId: token.citizen_user_id,
      title: `Service Started (#${token.token_number})`,
      message: `Service has started for your token #${token.token_number}.`,
      notificationType: 'SERVICE_STARTED',
    });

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

    await createInAppNotification(client, {
      userId: token.citizen_user_id,
      title: `Service Completed (#${token.token_number})`,
      message: `Your service for token #${token.token_number} is complete.`,
      notificationType: 'SERVICE_COMPLETED',
    });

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

    await createInAppNotification(client, {
      userId: token.citizen_user_id,
      title: `Token #${token.token_number} Marked No-Show`,
      message: `Token #${token.token_number} was marked as no-show by the officer.`,
      notificationType: 'TOKEN_NO_SHOW',
    });

    return mapTokenRow(updated.rows[0]);
  });
}
