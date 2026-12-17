import { describe, it, expect, vi } from 'vitest';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import {
  bookTokenInQueue,
  cancelCitizenToken,
} from '../../backend/src/repositories/tokenRepo.js';
import {
  bookTokenHandler,
  cancelCitizenTokenHandler,
  getCitizenTokenHandler,
} from '../../backend/src/handlers/citizen.js';
import type { AuthorizedUserContext } from '../../backend/src/middleware/auth.js';
import {
  ConflictError,
  ForbiddenError,
} from '../../backend/src/utils/errors.js';

const QUEUE_ID = '660e8400-e29b-41d4-a716-446655440001';
const SERVICE_ID = '550e8400-e29b-41d4-a716-446655440000';
const TOKEN_ID = '770e8400-e29b-41d4-a716-446655440002';

function citizenCtx(id = 'citizen-1'): AuthorizedUserContext {
  return {
    authUser: { userId: 'sub-cit-1', role: 'CITIZEN', groups: ['CITIZEN'] },
    dbUser: {
      id,
      cognitoSub: 'sub-cit-1',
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

function makeQueueRow(overrides: Record<string, unknown> = {}) {
  return {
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
    ...overrides,
  };
}

function makeTokenRow(overrides: Record<string, unknown> = {}) {
  return {
    id: TOKEN_ID,
    queue_id: QUEUE_ID,
    facility_id: 'fac-1',
    service_id: SERVICE_ID,
    citizen_user_id: 'citizen-1',
    token_number: 1,
    status: 'BOOKED',
    booked_at: new Date(),
    cancelled_at: null,
    arrived_at: null,
    serving_at: null,
    completed_at: null,
    ...overrides,
  };
}

describe('Step 9: Citizen Token Booking & Cancellation', () => {
  it('allocates sequential unique token numbers and increments queue counter', async () => {
    let nextNumber = 1;
    const txRunner = (async (fn: (c: never) => Promise<unknown>) =>
      fn({
        query: async (sql: string) => {
          if (sql.includes('FROM queues q')) {
            return { rows: [makeQueueRow({ next_token_number: nextNumber })] };
          }
          if (sql.includes("status IN ('BOOKED', 'ARRIVED', 'SERVING')")) {
            return { rows: [] };
          }
          if (sql.includes('UPDATE queues')) {
            nextNumber += 1;
            return { rows: [] };
          }
          if (sql.includes('INSERT INTO tokens')) {
            return { rows: [makeTokenRow({ token_number: nextNumber - 1 })] };
          }
          return { rows: [] };
        },
      } as never)) as never;

    const first = await bookTokenInQueue(QUEUE_ID, 'citizen-1', SERVICE_ID, txRunner);
    const second = await bookTokenInQueue(QUEUE_ID, 'citizen-2', SERVICE_ID, txRunner);

    expect(first.tokenNumber).toBe(1);
    expect(second.tokenNumber).toBe(2);
    expect(nextNumber).toBe(3);
  });

  it('rejects booking when queue is CLOSED, PAUSED, full, unapproved, or inactive', async () => {
    const mkTx = (queueOverrides: Record<string, unknown>) =>
      (async (fn: (c: never) => Promise<unknown>) =>
        fn({
          query: async (sql: string) => {
            if (sql.includes('FROM queues q')) {
              return { rows: [makeQueueRow(queueOverrides)] };
            }
            return { rows: [] };
          },
        } as never)) as never;

    await expect(bookTokenInQueue(QUEUE_ID, 'c1', undefined, mkTx({ status: 'CLOSED' }))).rejects.toThrow(
      ConflictError
    );
    await expect(bookTokenInQueue(QUEUE_ID, 'c1', undefined, mkTx({ status: 'PAUSED' }))).rejects.toThrow(
      ConflictError
    );
    await expect(
      bookTokenInQueue(QUEUE_ID, 'c1', undefined, mkTx({ next_token_number: 51, daily_capacity: 50 }))
    ).rejects.toThrow(ConflictError);
    await expect(
      bookTokenInQueue(QUEUE_ID, 'c1', undefined, mkTx({ approval_status: 'PENDING' }))
    ).rejects.toThrow(ForbiddenError);
    await expect(
      bookTokenInQueue(QUEUE_ID, 'c1', undefined, mkTx({ service_active: false }))
    ).rejects.toThrow(ConflictError);
  });

  it('prevents duplicate active booking in the same queue with 409 Conflict', async () => {
    const dupTx = (async (fn: (c: never) => Promise<unknown>) =>
      fn({
        query: async (sql: string) => {
          if (sql.includes('FROM queues q')) {
            return { rows: [makeQueueRow()] };
          }
          if (sql.includes("status IN ('BOOKED', 'ARRIVED', 'SERVING')")) {
            return { rows: [{ id: 'existing-active-token' }] };
          }
          return { rows: [] };
        },
      } as never)) as never;

    await expect(bookTokenInQueue(QUEUE_ID, 'citizen-1', undefined, dupTx)).rejects.toThrow(
      ConflictError
    );
  });

  it('cancels own BOOKED token without reusing token numbers and blocks invalid cancellations', async () => {
    const mkCancelTx = (tokenOverrides: Record<string, unknown>) =>
      (async (fn: (c: never) => Promise<unknown>) =>
        fn({
          query: async (sql: string) => {
            if (sql.includes('SELECT * FROM tokens')) {
              return { rows: [makeTokenRow(tokenOverrides)] };
            }
            if (sql.includes('UPDATE tokens')) {
              return { rows: [makeTokenRow({ ...tokenOverrides, status: 'CANCELLED', cancelled_at: new Date() })] };
            }
            return { rows: [] };
          },
        } as never)) as never;

    const cancelled = await cancelCitizenToken(TOKEN_ID, 'citizen-1', mkCancelTx({ status: 'BOOKED' }));
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.cancelledAt).not.toBeNull();

    // Another citizen cannot cancel
    await expect(
      cancelCitizenToken(TOKEN_ID, 'citizen-2', mkCancelTx({ citizen_user_id: 'citizen-1' }))
    ).rejects.toThrow(ForbiddenError);

    // SERVING or COMPLETED cannot be cancelled
    await expect(
      cancelCitizenToken(TOKEN_ID, 'citizen-1', mkCancelTx({ status: 'SERVING' }))
    ).rejects.toThrow(ConflictError);

    await expect(
      cancelCitizenToken(TOKEN_ID, 'citizen-1', mkCancelTx({ status: 'COMPLETED' }))
    ).rejects.toThrow(ConflictError);
  });

  it('enforces citizen ownership and auth in HTTP handlers', async () => {
    const event = {
      pathParameters: { queueId: QUEUE_ID, tokenId: TOKEN_ID },
      body: JSON.stringify({ serviceId: SERVICE_ID }),
    } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

    const bookRes = await bookTokenHandler(event, {
      requireCitizen: async () => citizenCtx(),
      bookTokenInQueue: vi.fn().mockResolvedValue(makeTokenRow({ token_number: 5 })),
    });
    expect(bookRes.statusCode).toBe(201);

    const otherUserRes = await getCitizenTokenHandler(event, {
      requireCitizen: async () => citizenCtx('citizen-2'),
      getCitizenTokenById: vi
        .fn()
        .mockRejectedValue(new ForbiddenError('You are not authorized to access this token')),
    });
    expect(otherUserRes.statusCode).toBe(403);

    const cancelRes = await cancelCitizenTokenHandler(event, {
      requireCitizen: async () => citizenCtx(),
      cancelCitizenToken: vi.fn().mockResolvedValue(makeTokenRow({ status: 'CANCELLED' })),
    });
    expect(cancelRes.statusCode).toBe(200);
  });
});
