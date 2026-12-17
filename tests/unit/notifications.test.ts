import { describe, it, expect, vi } from 'vitest';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import {
  listNotificationsHandler,
  markAllNotificationsReadHandler,
  markNotificationReadHandler,
  unreadCountHandler,
} from '../../backend/src/handlers/account.js';
import { createInAppNotification } from '../../backend/src/repositories/notificationRepo.js';
import { bookTokenInQueue, cancelCitizenToken } from '../../backend/src/repositories/tokenRepo.js';
import {
  callNextToken,
  completeTokenService,
  markTokenNoShow,
} from '../../backend/src/repositories/queueRepo.js';
import type { AuthorizedUserContext } from '../../backend/src/middleware/auth.js';
import { ConflictError, ForbiddenError } from '../../backend/src/utils/errors.js';

const NOTIF_ID = '880e8400-e29b-41d4-a716-446655440003';
const QUEUE_ID = '660e8400-e29b-41d4-a716-446655440001';
const SERVICE_ID = '550e8400-e29b-41d4-a716-446655440000';
const TOKEN_ID = '770e8400-e29b-41d4-a716-446655440002';

function authCtx(id = 'user-1'): AuthorizedUserContext {
  return {
    authUser: { userId: 'sub-1', role: 'CITIZEN', groups: ['CITIZEN'] },
    dbUser: {
      id,
      cognitoSub: 'sub-1',
      fullName: 'Rohan Citizen',
      email: 'rohan@example.in',
      phone: '+919876543210',
      role: 'CITIZEN',
      isActive: true,
      createdAt: '2026-12-17T00:00:00.000Z',
      updatedAt: '2026-12-17T00:00:00.000Z',
    },
  };
}

describe('Step 12: In-App Notifications & Transactional Events', () => {
  it('creates an in-app notification using the transactional client', async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [
        {
          id: NOTIF_ID,
          user_id: 'user-1',
          title: 'Token #1 Booked',
          message: 'Your token is booked.',
          notification_type: 'TOKEN_BOOKED',
          channel: 'IN_APP',
          delivery_status: 'SENT',
          read_at: null,
          sent_at: new Date(),
          created_at: new Date(),
        },
      ],
    });

    const created = await createInAppNotification(
      { query },
      {
        userId: 'user-1',
        title: 'Token #1 Booked',
        message: 'Your token is booked.',
        notificationType: 'TOKEN_BOOKED',
      }
    );

    expect(created.isRead).toBe(false);
    expect(created.channel).toBe('IN_APP');
    expect(created.notificationType).toBe('TOKEN_BOOKED');
  });

  it('retrieves paginated notifications, unread count, mark-one-read, and mark-all-read', async () => {
    const event = {
      pathParameters: { notificationId: NOTIF_ID },
      queryStringParameters: { page: '1', limit: '10' },
    } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

    const listRes = await listNotificationsHandler(event, {
      requireActiveUser: async () => authCtx(),
      listUserNotifications: vi.fn().mockResolvedValue({
        notifications: [],
        unreadCount: 2,
        pagination: { page: 1, limit: 10, total: 2, totalPages: 1 },
      }),
    });
    expect(listRes.statusCode).toBe(200);
    expect(JSON.parse(listRes.body ?? '{}').data.unreadCount).toBe(2);

    const countRes = await unreadCountHandler(event, {
      requireActiveUser: async () => authCtx(),
      getUnreadNotificationCount: vi.fn().mockResolvedValue(3),
    });
    expect(JSON.parse(countRes.body ?? '{}').data.unreadCount).toBe(3);

    const readOneRes = await markNotificationReadHandler(event, {
      requireActiveUser: async () => authCtx(),
      markNotificationAsRead: vi.fn().mockResolvedValue({ id: NOTIF_ID, isRead: true }),
    });
    expect(readOneRes.statusCode).toBe(200);

    const readAllRes = await markAllNotificationsReadHandler(event, {
      requireActiveUser: async () => authCtx(),
      markAllNotificationsAsRead: vi.fn().mockResolvedValue({ updatedCount: 3 }),
    });
    expect(JSON.parse(readAllRes.body ?? '{}').data.updatedCount).toBe(3);
  });

  it('blocks unauthorized user from marking another user notification as read', async () => {
    const event = {
      pathParameters: { notificationId: NOTIF_ID },
    } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

    const res = await markNotificationReadHandler(event, {
      requireActiveUser: async () => authCtx('user-2'),
      markNotificationAsRead: vi
        .fn()
        .mockRejectedValue(new ForbiddenError('You are not authorized to modify this notification')),
    });
    expect(res.statusCode).toBe(403);
  });

  it('creates booking and cancellation notifications inside the same transaction', async () => {
    const insertedNotifications: string[] = [];

    const bookTx = (async (fn: (c: never) => Promise<unknown>) =>
      fn({
        query: async (sql: string, params?: unknown[]) => {
          if (sql.includes('INSERT INTO notifications')) {
            insertedNotifications.push(String(params?.[3]));
            return {
              rows: [
                {
                  id: NOTIF_ID,
                  user_id: 'u1',
                  title: 't',
                  message: 'm',
                  notification_type: String(params?.[3]),
                  channel: 'IN_APP',
                  delivery_status: 'SENT',
                  read_at: null,
                  sent_at: new Date(),
                  created_at: new Date(),
                },
              ],
            };
          }
          if (sql.includes('FROM queues q')) {
            return {
              rows: [
                {
                  id: QUEUE_ID,
                  service_id: SERVICE_ID,
                  queue_date: '2026-12-17',
                  status: 'OPEN',
                  current_token_number: 0,
                  next_token_number: 1,
                  facility_id: 'fac-1',
                  service_active: true,
                  daily_capacity: 50,
                  approval_status: 'APPROVED',
                },
              ],
            };
          }
          if (sql.includes("status IN ('BOOKED', 'ARRIVED', 'SERVING')")) {
            return { rows: [] };
          }
          if (sql.includes('INSERT INTO tokens')) {
            return {
              rows: [
                {
                  id: TOKEN_ID,
                  queue_id: QUEUE_ID,
                  facility_id: 'fac-1',
                  service_id: SERVICE_ID,
                  citizen_user_id: 'citizen-1',
                  token_number: 1,
                  status: 'BOOKED',
                  booked_at: new Date(),
                  arrived_at: null,
                  serving_at: null,
                  completed_at: null,
                },
              ],
            };
          }
          if (sql.includes('SELECT created_by AS officer_id')) {
            return { rows: [{ officer_id: 'officer-1' }] };
          }
          return { rows: [] };
        },
      } as never)) as never;

    await bookTokenInQueue(QUEUE_ID, 'citizen-1', SERVICE_ID, bookTx);
    expect(insertedNotifications).toEqual(['TOKEN_BOOKED', 'NEW_TOKEN_BOOKED']);

    insertedNotifications.length = 0;
    const cancelTx = (async (fn: (c: never) => Promise<unknown>) =>
      fn({
        query: async (sql: string, params?: unknown[]) => {
          if (sql.includes('INSERT INTO notifications')) {
            insertedNotifications.push(String(params?.[3]));
            return {
              rows: [
                {
                  id: NOTIF_ID,
                  user_id: 'u1',
                  title: 't',
                  message: 'm',
                  notification_type: String(params?.[3]),
                  channel: 'IN_APP',
                  delivery_status: 'SENT',
                  read_at: null,
                  sent_at: new Date(),
                  created_at: new Date(),
                },
              ],
            };
          }
          if (sql.includes('SELECT * FROM tokens')) {
            return {
              rows: [
                {
                  id: TOKEN_ID,
                  queue_id: QUEUE_ID,
                  facility_id: 'fac-1',
                  service_id: SERVICE_ID,
                  citizen_user_id: 'citizen-1',
                  token_number: 1,
                  status: 'BOOKED',
                  booked_at: new Date(),
                  arrived_at: null,
                  serving_at: null,
                  completed_at: null,
                },
              ],
            };
          }
          if (sql.includes('UPDATE tokens')) {
            return {
              rows: [
                {
                  id: TOKEN_ID,
                  queue_id: QUEUE_ID,
                  facility_id: 'fac-1',
                  service_id: SERVICE_ID,
                  citizen_user_id: 'citizen-1',
                  token_number: 1,
                  status: 'CANCELLED',
                  booked_at: new Date(),
                  cancelled_at: new Date(),
                  arrived_at: null,
                  serving_at: null,
                  completed_at: null,
                },
              ],
            };
          }
          if (sql.includes('SELECT created_by AS officer_id')) {
            return { rows: [{ officer_id: 'officer-1' }] };
          }
          return { rows: [] };
        },
      } as never)) as never;

    await cancelCitizenToken(TOKEN_ID, 'citizen-1', cancelTx);
    expect(insertedNotifications).toEqual(['TOKEN_CANCELLED', 'TOKEN_CANCELLED_BY_CITIZEN']);
  });

  it('creates call-next, complete, and no-show notifications, and skips notifications on failed ops', async () => {
    const types: string[] = [];
    const mkQueueTx = (tokenStatus: string, nextStatus: string) =>
      (async (fn: (c: never) => Promise<unknown>) =>
        fn({
          query: async (sql: string, params?: unknown[]) => {
            if (sql.includes('INSERT INTO notifications')) {
              types.push(String(params?.[3]));
              return {
                rows: [
                  {
                    id: NOTIF_ID,
                    user_id: 'cit-1',
                    title: 't',
                    message: 'm',
                    notification_type: String(params?.[3]),
                    channel: 'IN_APP',
                    delivery_status: 'SENT',
                    read_at: null,
                    sent_at: new Date(),
                    created_at: new Date(),
                  },
                ],
              };
            }
            if (sql.includes('FROM queues q')) {
              return {
                rows: [
                  {
                    id: QUEUE_ID,
                    service_id: SERVICE_ID,
                    queue_date: '2026-12-17',
                    status: 'OPEN',
                    current_token_number: 0,
                    next_token_number: 2,
                    approval_status: 'APPROVED',
                    created_by: 'officer-1',
                    is_assigned: false,
                    created_at: new Date(),
                    updated_at: new Date(),
                  },
                ],
              };
            }
            if (sql.includes('UPDATE tokens')) {
              return {
                rows: [
                  {
                    id: TOKEN_ID,
                    queue_id: QUEUE_ID,
                    facility_id: 'fac-1',
                    service_id: SERVICE_ID,
                    citizen_user_id: 'cit-1',
                    token_number: 1,
                    status: nextStatus,
                    booked_at: new Date(),
                    arrived_at: null,
                    serving_at: new Date(),
                    completed_at: null,
                  },
                ],
              };
            }
            if (sql.includes("status = 'SERVING'")) {
              return { rows: [] };
            }
            if (sql.includes("status IN ('ARRIVED', 'BOOKED')") || sql.includes('SELECT * FROM tokens')) {
              return {
                rows: [
                  {
                    id: TOKEN_ID,
                    queue_id: QUEUE_ID,
                    facility_id: 'fac-1',
                    service_id: SERVICE_ID,
                    citizen_user_id: 'cit-1',
                    token_number: 1,
                    status: tokenStatus,
                    booked_at: new Date(),
                    arrived_at: null,
                    serving_at: null,
                    completed_at: null,
                  },
                ],
              };
            }
            return { rows: [] };
          },
        } as never)) as never;

    await callNextToken(QUEUE_ID, 'officer-1', mkQueueTx('ARRIVED', 'SERVING'));
    await completeTokenService(QUEUE_ID, TOKEN_ID, 'officer-1', mkQueueTx('SERVING', 'COMPLETED'));
    await markTokenNoShow(QUEUE_ID, TOKEN_ID, 'officer-1', mkQueueTx('ARRIVED', 'NO_SHOW'));
    expect(types).toEqual(['TOKEN_CALLED', 'SERVICE_COMPLETED', 'TOKEN_NO_SHOW']);

    // Failed transition does NOT create a notification
    types.length = 0;
    await expect(
      completeTokenService(QUEUE_ID, TOKEN_ID, 'officer-1', mkQueueTx('BOOKED', 'COMPLETED'))
    ).rejects.toThrow(ConflictError);
    expect(types).toEqual([]);
  });
});
