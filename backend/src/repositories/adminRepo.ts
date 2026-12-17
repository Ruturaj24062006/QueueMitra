import { query, withTransaction } from './db.js';
import { createInAppNotification } from './notificationRepo.js';
import type { CognitoService } from '../services/cognitoAuth.js';
import type { QueueStatus, UserRole } from '../types.js';
import { formatPgDate, getBusinessDateIST } from '../utils/date.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../utils/errors.js';

export interface AdminDashboardStats {
  facilities: {
    total: number;
    approved: number;
    pending: number;
    rejected: number;
  };
  officers: {
    active: number;
    pendingOrInactive: number;
  };
  queues: {
    open: number;
    paused: number;
    closed: number;
  };
  todaysTokens: number;
  dailyTokenActivity: Array<{ date: string; count: number }>;
}

export interface AdminOfficerRecord {
  id: string;
  cognitoSub: string;
  fullName: string;
  email: string;
  phone: string | null;
  role: UserRole;
  isActive: boolean;
  assignedFacilitiesCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminQueueOverviewItem {
  queueId: string;
  facilityId: string;
  facilityName: string;
  facilityCity: string;
  serviceId: string;
  serviceName: string;
  queueDate: string;
  status: QueueStatus;
  currentTokenNumber: number;
  waitingCount: number;
  completedCount: number;
  averageServiceMinutes: number;
}

export interface AuditLogItem {
  id: string;
  actorUserId: string | null;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface PaginatedAuditLogs {
  logs: AuditLogItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

function toIso(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : String(v);
}

export async function getAdminDashboardStats(): Promise<AdminDashboardStats> {
  const businessDate = getBusinessDateIST();

  const [facRes, offRes, qRes, tokRes, activityRes] = await Promise.all([
    query<{
      total: string;
      approved: string;
      pending: string;
      rejected: string;
    }>(`
      SELECT
        COUNT(*)::text AS total,
        COUNT(*) FILTER (WHERE approval_status = 'APPROVED')::text AS approved,
        COUNT(*) FILTER (WHERE approval_status = 'PENDING')::text AS pending,
        COUNT(*) FILTER (WHERE approval_status = 'REJECTED')::text AS rejected
      FROM facilities
    `),
    query<{ active: string; inactive: string }>(`
      SELECT
        COUNT(*) FILTER (WHERE is_active = TRUE)::text AS active,
        COUNT(*) FILTER (WHERE is_active = FALSE)::text AS inactive
      FROM users
      WHERE role = 'OFFICER'
    `),
    query<{ open: string; paused: string; closed: string }>(
      `
      SELECT
        COUNT(*) FILTER (WHERE status = 'OPEN')::text AS open,
        COUNT(*) FILTER (WHERE status = 'PAUSED')::text AS paused,
        COUNT(*) FILTER (WHERE status = 'CLOSED')::text AS closed
      FROM queues
      WHERE queue_date = $1::date
      `,
      [businessDate]
    ),
    query<{ total: string }>(
      `
      SELECT COUNT(*)::text AS total
      FROM tokens t
      JOIN queues q ON q.id = t.queue_id
      WHERE q.queue_date = $1::date
      `,
      [businessDate]
    ),
    query<{ day: Date | string; count: string }>(`
      SELECT q.queue_date AS day, COUNT(t.id)::text AS count
      FROM queues q
      LEFT JOIN tokens t ON t.queue_id = q.id
      WHERE q.queue_date >= CURRENT_DATE - INTERVAL '6 days'
      GROUP BY q.queue_date
      ORDER BY q.queue_date ASC
    `),
  ]);

  const f = facRes.rows[0];
  const o = offRes.rows[0];
  const q = qRes.rows[0];

  return {
    facilities: {
      total: Number(f?.total ?? 0),
      approved: Number(f?.approved ?? 0),
      pending: Number(f?.pending ?? 0),
      rejected: Number(f?.rejected ?? 0),
    },
    officers: {
      active: Number(o?.active ?? 0),
      pendingOrInactive: Number(o?.inactive ?? 0),
    },
    queues: {
      open: Number(q?.open ?? 0),
      paused: Number(q?.paused ?? 0),
      closed: Number(q?.closed ?? 0),
    },
    todaysTokens: Number(tokRes.rows[0]?.total ?? 0),
    dailyTokenActivity: activityRes.rows.map((r) => ({
      date: formatPgDate(r.day),
      count: Number(r.count),
    })),
  };
}

export async function listOfficersForAdmin(
  status?: 'PENDING' | 'ACTIVE'
): Promise<AdminOfficerRecord[]> {
  let filter = '';
  if (status === 'PENDING') {
    filter = 'AND u.is_active = FALSE';
  } else if (status === 'ACTIVE') {
    filter = 'AND u.is_active = TRUE';
  }

  const res = await query<{
    id: string;
    cognito_sub: string;
    full_name: string;
    email: string;
    phone: string | null;
    role: UserRole;
    is_active: boolean;
    assigned_count: string;
    created_at: Date | string;
    updated_at: Date | string;
  }>(
    `
    SELECT
      u.id,
      u.cognito_sub,
      u.full_name,
      u.email,
      u.phone,
      u.role,
      u.is_active,
      (
        SELECT COUNT(*)::text
        FROM facility_officers fo
        WHERE fo.officer_user_id = u.id AND fo.status = 'ACTIVE'
      ) AS assigned_count,
      u.created_at,
      u.updated_at
    FROM users u
    WHERE u.role = 'OFFICER' ${filter}
    ORDER BY u.is_active ASC, u.created_at DESC
    `
  );

  return res.rows.map((r) => ({
    id: r.id,
    cognitoSub: r.cognito_sub,
    fullName: r.full_name,
    email: r.email,
    phone: r.phone,
    role: r.role,
    isActive: r.is_active,
    assignedFacilitiesCount: Number(r.assigned_count ?? 0),
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at),
  }));
}

export async function approveOfficer(
  officerId: string,
  adminUserId: string,
  cognitoSvc?: Pick<CognitoService, 'addUserToGroup'>,
  txRunner = withTransaction
): Promise<AdminOfficerRecord> {
  if (officerId === adminUserId) {
    throw new ForbiddenError('Administrators cannot approve their own account');
  }

  // Step 1: Pre-check officer row before calling external Cognito API
  const preCheck = await query<{
    id: string;
    email: string;
    is_active: boolean;
  }>(`SELECT id, email, is_active FROM users WHERE id = $1 AND role = 'OFFICER' LIMIT 1`, [
    officerId,
  ]);

  if (preCheck.rows.length === 0) {
    throw new NotFoundError('Officer account not found');
  }
  if (preCheck.rows[0].is_active) {
    throw new ConflictError('Officer account is already approved and active');
  }

  // Step 2: Sync Cognito group BEFORE granting active DB permissions.
  // If Cognito fails, PostgreSQL is NOT updated (officer remains is_active = FALSE).
  if (cognitoSvc) {
    try {
      await cognitoSvc.addUserToGroup(preCheck.rows[0].email, 'OFFICER');
    } catch (err) {
      await query(
        `
        INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        VALUES ($1, 'OFFICER_APPROVAL_COGNITO_FAILED', 'USER', $2, $3::jsonb)
        `,
        [
          adminUserId,
          officerId,
          JSON.stringify({
            error: err instanceof Error ? err.message : 'Cognito group assignment failed',
          }),
        ]
      );
      throw err;
    }
  }

  // Step 3: Commit active status in PostgreSQL transaction.
  // If DB fails here, officer still has is_active = FALSE so requireActiveUser() blocks access,
  // and retrying approveOfficer() safely re-runs idempotent AdminAddUserToGroup.
  return txRunner(async (client) => {
    const existing = await client.query<{
      id: string;
      cognito_sub: string;
      full_name: string;
      email: string;
      phone: string | null;
      role: UserRole;
      is_active: boolean;
      created_at: Date | string;
      updated_at: Date | string;
    }>(`SELECT * FROM users WHERE id = $1 AND role = 'OFFICER' FOR UPDATE`, [officerId]);

    if (existing.rows.length === 0) {
      throw new NotFoundError('Officer account not found');
    }
    if (existing.rows[0].is_active) {
      throw new ConflictError('Officer account is already approved and active');
    }

    const updated = await client.query<typeof existing.rows[0]>(
      `UPDATE users SET is_active = TRUE, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [officerId]
    );

    const officer = updated.rows[0];
    await client.query(
      `
      INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
      VALUES ($1, 'OFFICER_APPROVED', 'USER', $2, $3::jsonb)
      `,
      [adminUserId, officerId, JSON.stringify({ email: officer.email })]
    );

    await createInAppNotification(client, {
      userId: officerId,
      title: 'Officer Account Approved',
      message: 'Your officer account has been approved by an administrator.',
      notificationType: 'OFFICER_APPROVED',
    });

    return {
      id: officer.id,
      cognitoSub: officer.cognito_sub,
      fullName: officer.full_name,
      email: officer.email,
      phone: officer.phone,
      role: officer.role,
      isActive: officer.is_active,
      assignedFacilitiesCount: 0,
      createdAt: toIso(officer.created_at),
      updatedAt: toIso(officer.updated_at),
    };
  });
}

export async function rejectOfficer(
  officerId: string,
  adminUserId: string,
  reason: string,
  txRunner = withTransaction
): Promise<{ id: string; isActive: boolean; reason: string }> {
  return txRunner(async (client) => {
    const existing = await client.query<{ id: string; is_active: boolean }>(
      `SELECT id, is_active FROM users WHERE id = $1 AND role = 'OFFICER' FOR UPDATE`,
      [officerId]
    );

    if (existing.rows.length === 0) {
      throw new NotFoundError('Officer account not found');
    }

    await client.query(
      `UPDATE users SET is_active = FALSE, updated_at = NOW() WHERE id = $1`,
      [officerId]
    );

    await client.query(
      `
      INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
      VALUES ($1, 'OFFICER_REJECTED', 'USER', $2, $3::jsonb)
      `,
      [adminUserId, officerId, JSON.stringify({ reason })]
    );

    await createInAppNotification(client, {
      userId: officerId,
      title: 'Officer Registration Rejected',
      message: `Your officer registration request was rejected: ${reason}`,
      notificationType: 'OFFICER_REJECTED',
    });

    return { id: officerId, isActive: false, reason };
  });
}

export async function updateOfficerStatus(
  officerId: string,
  adminUserId: string,
  isActive: boolean,
  cognitoSvc?: Pick<CognitoService, 'addUserToGroup' | 'removeUserFromGroup'>,
  txRunner = withTransaction
): Promise<{ id: string; email: string; isActive: boolean; cognitoSynced: boolean }> {
  if (officerId === adminUserId && !isActive) {
    throw new ForbiddenError('Administrators cannot deactivate their own account');
  }

  const preCheck = await query<{ id: string; email: string; is_active: boolean }>(
    `SELECT id, email, is_active FROM users WHERE id = $1 AND role = 'OFFICER' LIMIT 1`,
    [officerId]
  );

  if (preCheck.rows.length === 0) {
    throw new NotFoundError('Officer account not found');
  }

  const targetEmail = preCheck.rows[0].email;

  // When activating: sync Cognito BEFORE granting active DB permissions
  if (isActive && cognitoSvc) {
    await cognitoSvc.addUserToGroup(targetEmail, 'OFFICER');
  }

  // Update PostgreSQL (source of truth for requireActiveUser)
  await txRunner(async (client) => {
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM users WHERE id = $1 AND role = 'OFFICER' FOR UPDATE`,
      [officerId]
    );
    if (existing.rows.length === 0) {
      throw new NotFoundError('Officer account not found');
    }

    await client.query(
      `UPDATE users SET is_active = $2, updated_at = NOW() WHERE id = $1`,
      [officerId, isActive]
    );

    await client.query(
      `
      INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
      VALUES ($1, $2, 'USER', $3, $4::jsonb)
      `,
      [
        adminUserId,
        isActive ? 'OFFICER_ACTIVATED' : 'OFFICER_DEACTIVATED',
        officerId,
        JSON.stringify({ isActive }),
      ]
    );
  });

  // When deactivating: DB is already FALSE (blocking all access via requireActiveUser).
  // Best-effort Cognito group removal with audit log if reconciliation is needed.
  let cognitoSynced = true;
  if (!isActive && cognitoSvc) {
    try {
      await cognitoSvc.removeUserFromGroup(targetEmail, 'OFFICER');
    } catch (err) {
      cognitoSynced = false;
      await query(
        `
        INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        VALUES ($1, 'OFFICER_COGNITO_REMOVAL_PENDING', 'USER', $2, $3::jsonb)
        `,
        [
          adminUserId,
          officerId,
          JSON.stringify({
            error: err instanceof Error ? err.message : 'Cognito group removal failed',
          }),
        ]
      );
    }
  }

  return { id: officerId, email: targetEmail, isActive, cognitoSynced };
}

export async function listPlatformQueuesForAdmin(): Promise<AdminQueueOverviewItem[]> {
  const businessDate = getBusinessDateIST();
  const res = await query<{
    queue_id: string;
    facility_id: string;
    facility_name: string;
    facility_city: string;
    service_id: string;
    service_name: string;
    queue_date: Date | string;
    status: QueueStatus;
    current_token_number: number;
    average_service_minutes: number;
    waiting_count: string;
    completed_count: string;
  }>(
    `
    SELECT
      q.id AS queue_id,
      f.id AS facility_id,
      f.name AS facility_name,
      f.city AS facility_city,
      s.id AS service_id,
      s.name AS service_name,
      q.queue_date,
      q.status,
      q.current_token_number,
      s.average_service_minutes,
      COUNT(t.id) FILTER (WHERE t.status IN ('BOOKED', 'ARRIVED'))::text AS waiting_count,
      COUNT(t.id) FILTER (WHERE t.status = 'COMPLETED')::text AS completed_count
    FROM queues q
    JOIN services s ON s.id = q.service_id
    JOIN facilities f ON f.id = s.facility_id
    LEFT JOIN tokens t ON t.queue_id = q.id
    WHERE q.queue_date = $1::date
    GROUP BY q.id, f.id, s.id
    ORDER BY q.status ASC, f.name ASC, s.name ASC
    `,
    [businessDate]
  );

  return res.rows.map((r) => ({
    queueId: r.queue_id,
    facilityId: r.facility_id,
    facilityName: r.facility_name,
    facilityCity: r.facility_city,
    serviceId: r.service_id,
    serviceName: r.service_name,
    queueDate: formatPgDate(r.queue_date),
    status: r.status,
    currentTokenNumber: r.current_token_number,
    waitingCount: Number(r.waiting_count ?? 0),
    completedCount: Number(r.completed_count ?? 0),
    averageServiceMinutes: r.average_service_minutes,
  }));
}

export async function listAuditLogsForAdmin(filters: {
  action?: string;
  actorUserId?: string;
  fromDate?: string;
  toDate?: string;
  page: number;
  limit: number;
}): Promise<PaginatedAuditLogs> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filters.action) {
    params.push(filters.action);
    conditions.push(`a.action = $${params.length}`);
  }
  if (filters.actorUserId) {
    params.push(filters.actorUserId);
    conditions.push(`a.actor_user_id = $${params.length}`);
  }
  if (filters.fromDate) {
    params.push(filters.fromDate);
    conditions.push(`a.created_at >= $${params.length}::date`);
  }
  if (filters.toDate) {
    params.push(filters.toDate);
    conditions.push(`a.created_at < ($${params.length}::date + INTERVAL '1 day')`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const countRes = await query<{ total: string }>(
    `SELECT COUNT(*)::text AS total FROM audit_logs a ${whereClause}`,
    params
  );
  const total = Number(countRes.rows[0]?.total ?? 0);

  const offset = (filters.page - 1) * filters.limit;
  const listParams = [...params, filters.limit, offset];
  const res = await query<{
    id: string;
    actor_user_id: string | null;
    actor_name: string | null;
    actor_role: string | null;
    action: string;
    entity_type: string;
    entity_id: string | null;
    metadata: Record<string, unknown>;
    created_at: Date | string;
  }>(
    `
    SELECT
      a.id,
      a.actor_user_id,
      u.full_name AS actor_name,
      u.role AS actor_role,
      a.action,
      a.entity_type,
      a.entity_id,
      a.metadata,
      a.created_at
    FROM audit_logs a
    LEFT JOIN users u ON u.id = a.actor_user_id
    ${whereClause}
    ORDER BY a.created_at DESC
    LIMIT $${listParams.length - 1} OFFSET $${listParams.length}
    `,
    listParams
  );

  return {
    logs: res.rows.map((r) => ({
      id: r.id,
      actorUserId: r.actor_user_id,
      actorName: r.actor_name,
      actorRole: r.actor_role,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      metadata: r.metadata ?? {},
      createdAt: toIso(r.created_at),
    })),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / filters.limit),
    },
  };
}
