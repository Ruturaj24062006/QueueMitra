import { describe, it, expect, vi } from 'vitest';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import {
  callNextToken,
  closeQueue,
  completeTokenService,
  markTokenNoShow,
  openTodayQueue,
  pauseQueue,
  resumeQueue,
  startTokenService,
} from '../../backend/src/repositories/queueRepo.js';
import {
  callNextTokenHandler,
  getTodayQueueHandler,
  openTodayQueueHandler,
} from '../../backend/src/handlers/officer.js';
import { getBusinessDateIST } from '../../backend/src/utils/date.js';
import type { AuthorizedUserContext } from '../../backend/src/middleware/auth.js';
import { ConflictError, ForbiddenError } from '../../backend/src/utils/errors.js';

const SERVICE_ID = '550e8400-e29b-41d4-a716-446655440000';
const QUEUE_ID = '660e8400-e29b-41d4-a716-446655440001';
const TOKEN_ID = '770e8400-e29b-41d4-a716-446655440002';

function officerCtx(): AuthorizedUserContext {
  return {
    authUser: { userId: 'sub-off-1', role: 'OFFICER', groups: ['OFFICER'] },
    dbUser: {
      id: 'officer-1',
      cognitoSub: 'sub-off-1',
      fullName: 'Vikram Officer',
      email: 'officer@example.in',
      phone: '+919876543210',
      role: 'OFFICER',
      isActive: true,
      createdAt: '2026-12-17T00:00:00.000Z',
      updatedAt: '2026-12-17T00:00:00.000Z',
    },
  };
}

function makeQueueRow(status: 'OPEN' | 'PAUSED' | 'CLOSED' = 'OPEN') {
  return {
    id: QUEUE_ID,
    service_id: SERVICE_ID,
    queue_date: '2026-12-17',
    status,
    current_token_number: 0,
    next_token_number: 1,
    approval_status: 'APPROVED',
    created_by: 'officer-1',
    is_assigned: false,
    created_at: new Date(),
    updated_at: new Date(),
  };
}

function makeTokenRow(status: string, tokenNumber = 1) {
  return {
    id: TOKEN_ID,
    queue_id: QUEUE_ID,
    facility_id: 'fac-1',
    service_id: SERVICE_ID,
    citizen_user_id: 'cit-1',
    token_number: tokenNumber,
    status,
    booked_at: new Date(),
    estimated_start_at: null,
    estimated_end_at: null,
    arrived_at: null,
    serving_at: null,
    completed_at: null,
  };
}

describe('Step 8: Queue Management & Officer Operations', () => {
  it('computes business date in Asia/Kolkata timezone', () => {
    // 2026-12-17 20:00 UTC is 2026-12-18 01:30 IST
    const utcEvening = new Date('2026-12-17T20:00:00.000Z');
    expect(getBusinessDateIST(utcEvening)).toBe('2026-12-18');
  });

  it('opens a new queue and returns existing open queue without creating duplicates', async () => {
    const audits: string[] = [];

    const firstOpenTx = (async (fn: (c: never) => Promise<unknown>) =>
      fn({
        query: async (sql: string) => {
          if (sql.includes('FROM services s')) {
            return {
              rows: [
                {
                  service_id: SERVICE_ID,
                  service_active: true,
                  facility_id: 'fac-1',
                  approval_status: 'APPROVED',
                  created_by: 'officer-1',
                  is_assigned: false,
                },
              ],
            };
          }
          if (sql.includes('FROM queues WHERE service_id')) {
            return { rows: [] };
          }
          if (sql.includes('INSERT INTO queues')) {
            return { rows: [makeQueueRow('OPEN')] };
          }
          if (sql.includes('INSERT INTO audit_logs')) {
            audits.push(sql);
          }
          return { rows: [] };
        },
      } as never)) as never;

    const opened = await openTodayQueue(SERVICE_ID, 'officer-1', firstOpenTx);
    expect(opened.status).toBe('OPEN');
    expect(audits).toHaveLength(1);

    // Duplicate open returns existing OPEN queue
    const existingOpenTx = (async (fn: (c: never) => Promise<unknown>) =>
      fn({
        query: async (sql: string) => {
          if (sql.includes('FROM services s')) {
            return {
              rows: [
                {
                  service_id: SERVICE_ID,
                  service_active: true,
                  facility_id: 'fac-1',
                  approval_status: 'APPROVED',
                  created_by: 'officer-1',
                  is_assigned: false,
                },
              ],
            };
          }
          if (sql.includes('FROM queues WHERE service_id')) {
            return { rows: [makeQueueRow('OPEN')] };
          }
          return { rows: [] };
        },
      } as never)) as never;

    const duplicate = await openTodayQueue(SERVICE_ID, 'officer-1', existingOpenTx);
    expect(duplicate.id).toBe(QUEUE_ID);
  });

  it('pauses, resumes, and closes queues while blocking resume on closed queues', async () => {
    const mkTx = (initialStatus: 'OPEN' | 'PAUSED' | 'CLOSED', nextStatus: 'OPEN' | 'PAUSED' | 'CLOSED') =>
      (async (fn: (c: never) => Promise<unknown>) =>
        fn({
          query: async (sql: string) => {
            if (sql.includes('FROM queues q')) {
              return { rows: [makeQueueRow(initialStatus)] };
            }
            if (sql.includes('UPDATE queues')) {
              return { rows: [makeQueueRow(nextStatus)] };
            }
            return { rows: [] };
          },
        } as never)) as never;

    const paused = await pauseQueue(QUEUE_ID, 'officer-1', mkTx('OPEN', 'PAUSED'));
    expect(paused.status).toBe('PAUSED');

    const resumed = await resumeQueue(QUEUE_ID, 'officer-1', mkTx('PAUSED', 'OPEN'));
    expect(resumed.status).toBe('OPEN');

    const closed = await closeQueue(QUEUE_ID, 'officer-1', mkTx('OPEN', 'CLOSED'));
    expect(closed.status).toBe('CLOSED');

    await expect(
      resumeQueue(QUEUE_ID, 'officer-1', mkTx('CLOSED', 'OPEN'))
    ).rejects.toThrow(ConflictError);
  });

  it('calls next token with locking and enforces only one SERVING token at a time', async () => {
    const callTx = (async (fn: (c: never) => Promise<unknown>) =>
      fn({
        query: async (sql: string) => {
          if (sql.includes('FROM queues q')) {
            return { rows: [makeQueueRow('OPEN')] };
          }
          if (sql.includes('UPDATE tokens')) {
            return { rows: [makeTokenRow('SERVING', 1)] };
          }
          if (sql.includes("status = 'SERVING'")) {
            return { rows: [] };
          }
          if (sql.includes("status IN ('ARRIVED', 'BOOKED')")) {
            return { rows: [makeTokenRow('ARRIVED', 1)] };
          }
          return { rows: [] };
        },
      } as never)) as never;

    const res = await callNextToken(QUEUE_ID, 'officer-1', callTx);
    expect(res.calledToken?.status).toBe('SERVING');

    // Already serving token blocks second call-next / start
    const alreadyServingTx = (async (fn: (c: never) => Promise<unknown>) =>
      fn({
        query: async (sql: string) => {
          if (sql.includes('FROM queues q')) {
            return { rows: [makeQueueRow('OPEN')] };
          }
          if (sql.includes("status = 'SERVING'")) {
            return { rows: [{ id: 'other-serving-token' }] };
          }
          return { rows: [] };
        },
      } as never)) as never;

    await expect(
      callNextToken(QUEUE_ID, 'officer-1', alreadyServingTx)
    ).rejects.toThrow(ConflictError);

    await expect(
      startTokenService(QUEUE_ID, TOKEN_ID, 'officer-1', alreadyServingTx)
    ).rejects.toThrow(ConflictError);
  });

  it('enforces valid token state transitions for complete and no-show', async () => {
    const mkTokenTx = (currentStatus: string, targetStatus: string) =>
      (async (fn: (c: never) => Promise<unknown>) =>
        fn({
          query: async (sql: string) => {
            if (sql.includes('FROM queues q')) {
              return { rows: [makeQueueRow('OPEN')] };
            }
            if (sql.includes('SELECT * FROM tokens')) {
              return { rows: [makeTokenRow(currentStatus, 1)] };
            }
            if (sql.includes('UPDATE tokens')) {
              return { rows: [makeTokenRow(targetStatus, 1)] };
            }
            return { rows: [] };
          },
        } as never)) as never;

    const completed = await completeTokenService(
      QUEUE_ID,
      TOKEN_ID,
      'officer-1',
      mkTokenTx('SERVING', 'COMPLETED')
    );
    expect(completed.status).toBe('COMPLETED');

    await expect(
      completeTokenService(QUEUE_ID, TOKEN_ID, 'officer-1', mkTokenTx('BOOKED', 'COMPLETED'))
    ).rejects.toThrow(ConflictError);

    const noShow = await markTokenNoShow(
      QUEUE_ID,
      TOKEN_ID,
      'officer-1',
      mkTokenTx('ARRIVED', 'NO_SHOW')
    );
    expect(noShow.status).toBe('NO_SHOW');

    await expect(
      markTokenNoShow(QUEUE_ID, TOKEN_ID, 'officer-1', mkTokenTx('COMPLETED', 'NO_SHOW'))
    ).rejects.toThrow(ConflictError);
  });

  it('blocks unauthorized officers and handles dashboard/handler endpoints', async () => {
    const event = {
      pathParameters: { serviceId: SERVICE_ID, queueId: QUEUE_ID },
    } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

    const unauthRes = await openTodayQueueHandler(event, {
      requireOfficer: async () => {
        throw new ForbiddenError('Role CITIZEN is not authorized');
      },
    });
    expect(unauthRes.statusCode).toBe(403);

    const dashRes = await getTodayQueueHandler(event, {
      requireOfficer: async () => officerCtx(),
      getTodayQueueDashboard: vi.fn().mockResolvedValue({
        queue: makeQueueRow('OPEN'),
        summary: {
          status: 'OPEN',
          totalTokens: 3,
          completedTokens: 1,
          waitingTokens: 1,
          currentlyServingToken: null,
          noShowCount: 1,
          cancelledCount: 0,
          currentTokenNumber: 2,
          nextEligibleToken: null,
        },
      }),
    });
    expect(dashRes.statusCode).toBe(200);
    expect(JSON.parse(dashRes.body ?? '{}').data.summary.totalTokens).toBe(3);

    const callRes = await callNextTokenHandler(event, {
      requireOfficer: async () => officerCtx(),
      callNextToken: vi.fn().mockResolvedValue({ calledToken: null }),
    });
    expect(callRes.statusCode).toBe(200);
  });
});
