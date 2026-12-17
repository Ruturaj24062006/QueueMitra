import type { QueryResult, QueryResultRow } from 'pg';
import { query } from './db.js';
import { ForbiddenError, NotFoundError } from '../utils/errors.js';

export type SimpleQueryable = {
  query: <T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: readonly unknown[]
  ) => Promise<QueryResult<T>>;
};

export interface NotificationRecord {
  id: string;
  userId: string;
  title: string;
  message: string;
  notificationType: string;
  channel: string;
  deliveryStatus: string;
  isRead: boolean;
  readAt: string | null;
  sentAt: string | null;
  createdAt: string;
}

export interface PaginatedNotifications {
  notifications: NotificationRecord[];
  unreadCount: number;
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

interface NotificationRow {
  id: string;
  user_id: string;
  title: string;
  message: string;
  notification_type: string;
  channel: string;
  delivery_status: string;
  read_at: Date | string | null;
  sent_at: Date | string | null;
  created_at: Date | string;
}

function toIso(v: Date | string | null | undefined): string | null {
  if (!v) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

function mapNotificationRow(row: NotificationRow): NotificationRecord {
  const readAt = toIso(row.read_at);
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    message: row.message,
    notificationType: row.notification_type,
    channel: row.channel,
    deliveryStatus: row.delivery_status,
    isRead: readAt !== null,
    readAt,
    sentAt: toIso(row.sent_at),
    createdAt: toIso(row.created_at) ?? '',
  };
}

export interface CreateNotificationInput {
  userId: string;
  title: string;
  message: string;
  notificationType: string;
}

/**
 * Inserts an in-app notification using the caller's transactional client
 * so queue/token changes and notifications commit or roll back atomically.
 */
export async function createInAppNotification(
  client: SimpleQueryable,
  input: CreateNotificationInput
): Promise<NotificationRecord> {
  const res = await client.query<NotificationRow>(
    `
    INSERT INTO notifications (
      user_id, title, message, notification_type, channel, delivery_status, sent_at
    )
    VALUES ($1, $2, $3, $4, 'IN_APP', 'SENT', NOW())
    RETURNING *
    `,
    [input.userId, input.title, input.message, input.notificationType]
  );

  if (!res.rows || res.rows.length === 0) {
    const nowIso = new Date().toISOString();
    return {
      id: 'pending-id',
      userId: input.userId,
      title: input.title,
      message: input.message,
      notificationType: input.notificationType,
      channel: 'IN_APP',
      deliveryStatus: 'SENT',
      isRead: false,
      readAt: null,
      sentAt: nowIso,
      createdAt: nowIso,
    };
  }

  return mapNotificationRow(res.rows[0]);
}

export async function notifyFacilityOfficers(
  client: SimpleQueryable,
  facilityId: string,
  input: Omit<CreateNotificationInput, 'userId'>
): Promise<void> {
  const officersRes = await client.query<{ officer_id: string }>(
    `
    SELECT created_by AS officer_id FROM facilities WHERE id = $1
    UNION
    SELECT officer_user_id AS officer_id
    FROM facility_officers
    WHERE facility_id = $1 AND status = 'ACTIVE'
    `,
    [facilityId]
  );

  for (const row of officersRes.rows) {
    await createInAppNotification(client, {
      userId: row.officer_id,
      ...input,
    });
  }
}

export async function notifyActiveQueueCitizens(
  client: SimpleQueryable,
  queueId: string,
  input: Omit<CreateNotificationInput, 'userId'>
): Promise<void> {
  const citizensRes = await client.query<{ citizen_user_id: string }>(
    `
    SELECT DISTINCT citizen_user_id
    FROM tokens
    WHERE queue_id = $1 AND status IN ('BOOKED', 'ARRIVED')
    `,
    [queueId]
  );

  for (const row of citizensRes.rows) {
    await createInAppNotification(client, {
      userId: row.citizen_user_id,
      ...input,
    });
  }
}

export async function listUserNotifications(
  userId: string,
  pagination: { page: number; limit: number }
): Promise<PaginatedNotifications> {
  const countRes = await query<{ total: string; unread: string }>(
    `
    SELECT
      COUNT(*)::text AS total,
      COUNT(*) FILTER (WHERE read_at IS NULL)::text AS unread
    FROM notifications
    WHERE user_id = $1
    `,
    [userId]
  );

  const total = Number(countRes.rows[0]?.total ?? 0);
  const unreadCount = Number(countRes.rows[0]?.unread ?? 0);
  const offset = (pagination.page - 1) * pagination.limit;

  const listRes = await query<NotificationRow>(
    `
    SELECT *
    FROM notifications
    WHERE user_id = $1
    ORDER BY created_at DESC
    LIMIT $2 OFFSET $3
    `,
    [userId, pagination.limit, offset]
  );

  return {
    notifications: listRes.rows.map(mapNotificationRow),
    unreadCount,
    pagination: {
      page: pagination.page,
      limit: pagination.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / pagination.limit),
    },
  };
}

export async function getUnreadNotificationCount(userId: string): Promise<number> {
  const res = await query<{ unread: string }>(
    'SELECT COUNT(*)::text AS unread FROM notifications WHERE user_id = $1 AND read_at IS NULL',
    [userId]
  );
  return Number(res.rows[0]?.unread ?? 0);
}

export async function markNotificationAsRead(
  notificationId: string,
  userId: string
): Promise<NotificationRecord> {
  const existing = await query<NotificationRow>(
    'SELECT * FROM notifications WHERE id = $1 LIMIT 1',
    [notificationId]
  );

  if (existing.rows.length === 0) {
    throw new NotFoundError('Notification not found');
  }

  if (existing.rows[0].user_id !== userId) {
    throw new ForbiddenError('You are not authorized to modify this notification');
  }

  const updated = await query<NotificationRow>(
    `
    UPDATE notifications
    SET read_at = COALESCE(read_at, NOW())
    WHERE id = $1
    RETURNING *
    `,
    [notificationId]
  );

  return mapNotificationRow(updated.rows[0]);
}

export async function markAllNotificationsAsRead(userId: string): Promise<{ updatedCount: number }> {
  const res = await query(
    'UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL',
    [userId]
  );

  return { updatedCount: res.rowCount ?? 0 };
}
