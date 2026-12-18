import { describe, expect, it, vi } from 'vitest';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { calculateQueueEta } from '../../backend/src/algorithms/eta.js';
import { delayQueueHandler, walkInTokenHandler } from '../../backend/src/handlers/officer.js';
import { rejoinCitizenTokenHandler } from '../../backend/src/handlers/citizen.js';
import { handler as noShowHandler } from '../../backend/src/handlers/noshow.js';
import { handler as jobsHandler } from '../../backend/src/handlers/jobs.js';
import {
  isFogCondition,
  resolveGracePeriodMinutes,
  startTokenGracePeriod,
} from '../../backend/src/services/graceTimer.js';

function makeOfficerEvent(
  pathParameters: Record<string, string>,
  body?: unknown
): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    version: '2.0',
    routeKey: 'POST /api/officer/queues/{queueId}',
    rawPath: '/api/officer/queues/test',
    rawQueryString: '',
    headers: { authorization: 'Bearer test-token' },
    pathParameters,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    isBase64Encoded: false,
    requestContext: {
      accountId: '123456789012',
      apiId: 'api-id',
      domainName: 'localhost',
      domainPrefix: 'localhost',
      http: {
        method: 'POST',
        path: '/api/officer/queues/test',
        protocol: 'HTTP/1.1',
        sourceIp: '127.0.0.1',
        userAgent: 'vitest',
      },
      requestId: 'req-1',
      routeKey: 'POST /api/officer/queues/{queueId}',
      stage: '$default',
      time: '',
      timeEpoch: Date.now(),
      authorizer: {
        jwt: {
          claims: { sub: 'officer-sub', 'cognito:groups': ['OFFICER'] },
          scopes: [],
        },
      },
    },
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

const VALID_QUEUE_ID = '11111111-1111-4111-8111-111111111111';
const VALID_TOKEN_ID = '22222222-2222-4222-8222-222222222222';
const VALID_USER_ID = '33333333-3333-4333-8333-333333333333';

const mockOfficerAuth = async () => ({
  claims: { sub: 'officer-sub', email: 'officer@test.local', groups: ['OFFICER' as const] },
  dbUser: {
    id: VALID_USER_ID,
    cognitoSub: 'officer-sub',
    fullName: 'Test Officer',
    email: 'officer@test.local',
    phone: '9999999999',
    role: 'OFFICER' as const,
    isActive: true,
    approvalStatus: 'APPROVED' as const,
  },
});

const mockCitizenAuth = async () => ({
  claims: { sub: 'citizen-sub', email: 'citizen@test.local', groups: ['CITIZEN' as const] },
  dbUser: {
    id: VALID_USER_ID,
    cognitoSub: 'citizen-sub',
    fullName: 'Test Citizen',
    email: 'citizen@test.local',
    phone: '8888888888',
    role: 'CITIZEN' as const,
    isActive: true,
    approvalStatus: 'APPROVED' as const,
  },
});

describe('Phases 1-5 Features', () => {
  describe('Phase 1: Queue Delay & ETA', () => {
    it('adds delayMinutes to estimatedWaitMinutes and orders by queuePosition', () => {
      const now = new Date('2026-01-15T05:00:00.000Z');
      const result = calculateQueueEta({
        queueId: VALID_QUEUE_ID,
        queueStatus: 'OPEN',
        fallbackServiceMinutes: 10,
        delayMinutes: 15,
        targetToken: {
          id: 'tok-rejoined',
          tokenNumber: 2,
          queuePosition: 5,
          status: 'BOOKED',
        },
        now,
        tokens: [
          {
            id: 'tok-1',
            tokenNumber: 1,
            queuePosition: 1,
            status: 'BOOKED',
            servingAt: null,
            completedAt: null,
          },
          {
            id: 'tok-rejoined',
            tokenNumber: 2,
            queuePosition: 5,
            status: 'BOOKED',
            servingAt: null,
            completedAt: null,
          },
          {
            id: 'tok-3',
            tokenNumber: 3,
            queuePosition: 3,
            status: 'BOOKED',
            servingAt: null,
            completedAt: null,
          },
        ],
      });

      expect(result.tokensAhead).toBe(2); // tok-1 and tok-3 are ahead
      expect(result.estimatedWaitMinutes).toBe(35); // 2 * 10 + 15 delay
      expect(result.delayMinutes).toBe(15);
    });

    it('delayQueueHandler validates delay range 0-240 and updates delay', async () => {
      const setQueueDelay = vi.fn().mockResolvedValue({ id: VALID_QUEUE_ID, delayMinutes: 20 });
      const res = await delayQueueHandler(makeOfficerEvent({ queueId: VALID_QUEUE_ID }, { delayMinutes: 20 }), {
        requireOfficer: mockOfficerAuth,
        setQueueDelay,
      });

      expect(res.statusCode).toBe(200);
      expect(setQueueDelay).toHaveBeenCalledWith(VALID_QUEUE_ID, VALID_USER_ID, 20);

      const badRes = await delayQueueHandler(
        makeOfficerEvent({ queueId: VALID_QUEUE_ID }, { delayMinutes: 300 }),
        { requireOfficer: mockOfficerAuth, setQueueDelay }
      );
      expect(badRes.statusCode).toBe(400);
    });
  });

  describe('Phase 2: Citizen Late Rejoin', () => {
    it('rejoinCitizenTokenHandler calls rejoinNoShowToken', async () => {
      const rejoinNoShowToken = vi.fn().mockResolvedValue({ id: VALID_TOKEN_ID, status: 'BOOKED' });
      const res = await rejoinCitizenTokenHandler(makeOfficerEvent({ tokenId: VALID_TOKEN_ID }), {
        requireCitizen: mockCitizenAuth,
        rejoinNoShowToken,
      });

      expect(res.statusCode).toBe(200);
      expect(rejoinNoShowToken).toHaveBeenCalledWith(VALID_TOKEN_ID, VALID_USER_ID);
    });
  });

  describe('Phase 3 & 4: Grace Timer, No-Show & Jobs', () => {
    it('detects fog conditions and computes 10 vs 20 minute grace periods', () => {
      expect(isFogCondition({ weatherCode: 45 })).toBe(true);
      expect(isFogCondition({ weatherCode: 3, visibilityMeters: 800 })).toBe(true);
      expect(isFogCondition({ weatherCode: 0, visibilityMeters: 5000 })).toBe(false);

      expect(resolveGracePeriodMinutes({ weatherCode: 0, visibilityMeters: 5000 }).graceMinutes).toBe(10);
      expect(resolveGracePeriodMinutes({ weatherCode: 45 }).graceMinutes).toBe(20);
    });

    it('startTokenGracePeriod sets 10 or 20 min grace window idempotently', async () => {
      const query = vi.fn().mockResolvedValue({ rows: [{ id: VALID_TOKEN_ID }] });
      const now = new Date('2026-01-15T05:00:00.000Z');
      const res = await startTokenGracePeriod(
        { query },
        { tokenId: VALID_TOKEN_ID, weather: { weatherCode: 45 }, now }
      );
      expect(res).toEqual({
        graceMinutes: 20,
        isFogExtended: true,
        graceExpiresAt: '2026-01-15T05:20:00.000Z',
      });
    });

    it('noshow handler processes valid token payload', async () => {
      const processExpiredGraceToken = vi.fn().mockResolvedValue({
        tokenId: VALID_TOKEN_ID,
        markedNoShow: true,
        reason: 'expired',
      });
      const out = await noShowHandler(
        { tokenId: VALID_TOKEN_ID, queueId: VALID_QUEUE_ID },
        { processExpiredGraceToken }
      );
      expect(out.markedNoShow).toBe(true);
      expect(processExpiredGraceToken).toHaveBeenCalledWith(VALID_TOKEN_ID, VALID_QUEUE_ID);
    });

    it('jobs handler runs scheduled grace checks, reminders, and stale queue closures', async () => {
      const queryFn = vi.fn()
        // 1. Expired grace query
        .mockResolvedValueOnce({ rows: [{ id: VALID_TOKEN_ID, queue_id: VALID_QUEUE_ID }] })
        // 2. Turn reminder query
        .mockResolvedValueOnce({ rows: [] })
        // 3. Stale queue close query
        .mockResolvedValueOnce({ rows: [{ id: VALID_QUEUE_ID }] });

      const processGraceFn = vi.fn().mockResolvedValue({
        tokenId: VALID_TOKEN_ID,
        markedNoShow: true,
        reason: 'expired',
      });

      const txRunner = vi.fn(async (fn: (client: unknown) => Promise<unknown>) =>
        fn({ query: vi.fn().mockResolvedValue({ rows: [{ id: VALID_QUEUE_ID }] }) })
      );

      const result = await jobsHandler(
        { source: 'aws.events' },
        {
          queryFn: queryFn as never,
          txRunner: txRunner as never,
          processGraceFn,
        }
      );

      expect(result).toEqual({
        expiredGraceProcessed: 1,
        expiredGraceMarkedNoShow: 1,
        remindersSent: 0,
        queuesAutoClosed: 1,
        errors: 0,
      });
    });
  });

  describe('Phase 5: Officer Walk-In Token', () => {
    it('walkInTokenHandler creates walk-in token with optional name and phone', async () => {
      const createWalkInToken = vi.fn().mockResolvedValue({
        id: VALID_TOKEN_ID,
        tokenNumber: 12,
        isWalkIn: true,
        walkInName: 'Ramesh Kumar',
      });
      const res = await walkInTokenHandler(
        makeOfficerEvent({ queueId: VALID_QUEUE_ID }, { citizenName: 'Ramesh Kumar', phone: '9876543210' }),
        { requireOfficer: mockOfficerAuth, createWalkInToken }
      );

      expect(res.statusCode).toBe(201);
      expect(createWalkInToken).toHaveBeenCalledWith(VALID_QUEUE_ID, VALID_USER_ID, {
        citizenName: 'Ramesh Kumar',
        phone: '9876543210',
      });
    });
  });
});
