import { describe, it, expect, vi } from 'vitest';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import {
  calculateQueueEta,
  computeAverageServiceMinutes,
  computeRemainingServingMinutes,
  formatTimeIST,
  type EtaTokenInput,
} from '../../backend/src/algorithms/eta.js';
import { getCitizenTokenEtaHandler } from '../../backend/src/handlers/citizen.js';
import { getOfficerQueueEtaHandler } from '../../backend/src/handlers/officer.js';
import { ForbiddenError } from '../../backend/src/utils/errors.js';

const NOW = new Date('2026-12-17T05:30:00.000Z'); // 11:00 AM IST
const QUEUE_ID = '660e8400-e29b-41d4-a716-446655440001';
const TOKEN_ID = '770e8400-e29b-41d4-a716-446655440002';

function makeTok(
  id: string,
  tokenNumber: number,
  status: EtaTokenInput['status'],
  servingAt: string | null = null,
  completedAt: string | null = null
): EtaTokenInput {
  return { id, tokenNumber, status, servingAt, completedAt };
}

describe('Step 10: Dynamic Queue ETA Engine', () => {
  it('1. handles an empty queue', () => {
    const res = calculateQueueEta({
      queueId: QUEUE_ID,
      queueStatus: 'OPEN',
      tokens: [],
      fallbackServiceMinutes: 10,
      now: NOW,
    });
    expect(res.waitingCount).toBe(0);
    expect(res.estimatedWaitMinutes).toBe(0);
    expect(res.estimatedWaitRangeMinutes).toEqual({ min: 0, max: 0 });
  });

  it('2. handles one waiting token (next in line)', () => {
    const target = makeTok('t1', 1, 'BOOKED');
    const res = calculateQueueEta({
      queueId: QUEUE_ID,
      queueStatus: 'OPEN',
      tokens: [target],
      fallbackServiceMinutes: 10,
      targetToken: target,
      now: NOW,
    });
    expect(res.tokensAhead).toBe(0);
    expect(res.estimatedWaitMinutes).toBe(0);
  });

  it('3. handles multiple waiting tokens', () => {
    const t1 = makeTok('t1', 1, 'BOOKED');
    const t2 = makeTok('t2', 2, 'ARRIVED');
    const t3 = makeTok('t3', 3, 'BOOKED');
    const res = calculateQueueEta({
      queueId: QUEUE_ID,
      queueStatus: 'OPEN',
      tokens: [t1, t2, t3],
      fallbackServiceMinutes: 10,
      targetToken: t3,
      now: NOW,
    });
    expect(res.tokensAhead).toBe(2);
    expect(res.estimatedWaitMinutes).toBe(20);
    expect(res.estimatedWaitRangeMinutes).toEqual({ min: 16, max: 24 });
  });

  it('4 & 5. accounts for currently serving token and remaining service time', () => {
    // Serving started 4 minutes ago; avg is 10 -> 6 mins remaining
    const servingStart = new Date(NOW.getTime() - 4 * 60_000).toISOString();
    const serving = makeTok('t1', 1, 'SERVING', servingStart);
    const waiting = makeTok('t2', 2, 'ARRIVED');

    expect(computeRemainingServingMinutes(serving, 10, NOW)).toBe(6);

    const res = calculateQueueEta({
      queueId: QUEUE_ID,
      queueStatus: 'OPEN',
      tokens: [serving, waiting],
      fallbackServiceMinutes: 10,
      targetToken: waiting,
      now: NOW,
    });
    expect(res.tokensAhead).toBe(0);
    expect(res.estimatedWaitMinutes).toBe(6);
    expect(res.currentlyServingTokenNumber).toBe(1);
  });

  it('6. uses historical average service duration when sample size is sufficient', () => {
    const completed = [
      makeTok('c1', 1, 'COMPLETED', '2026-12-17T04:00:00.000Z', '2026-12-17T04:06:00.000Z'), // 6m
      makeTok('c2', 2, 'COMPLETED', '2026-12-17T04:10:00.000Z', '2026-12-17T04:18:00.000Z'), // 8m
      makeTok('c3', 3, 'COMPLETED', '2026-12-17T04:20:00.000Z', '2026-12-17T04:30:00.000Z'), // 10m
    ];
    const avg = computeAverageServiceMinutes(completed, 15, 3);
    expect(avg.averageMinutes).toBe(8);
    expect(avg.sampleCount).toBe(3);
    expect(avg.isProvisional).toBe(false);
  });

  it('7 & 8. falls back to configured service duration when historical samples are insufficient', () => {
    const completed = [
      makeTok('c1', 1, 'COMPLETED', '2026-12-17T04:00:00.000Z', '2026-12-17T04:05:00.000Z'),
    ];
    const avg = computeAverageServiceMinutes(completed, 12, 3);
    expect(avg.averageMinutes).toBe(12);
    expect(avg.isProvisional).toBe(true);
  });

  it('9. handles PAUSED queue', () => {
    const t1 = makeTok('t1', 1, 'BOOKED');
    const res = calculateQueueEta({
      queueId: QUEUE_ID,
      queueStatus: 'PAUSED',
      tokens: [t1],
      fallbackServiceMinutes: 10,
      targetToken: t1,
      now: NOW,
    });
    expect(res.queueStatus).toBe('PAUSED');
    expect(res.estimatedWaitMinutes).toBeNull();
    expect(res.isProvisional).toBe(true);
    expect(res.reason).toMatch(/paused/i);
  });

  it('10. handles CLOSED queue', () => {
    const t1 = makeTok('t1', 1, 'BOOKED');
    const res = calculateQueueEta({
      queueId: QUEUE_ID,
      queueStatus: 'CLOSED',
      tokens: [t1],
      fallbackServiceMinutes: 10,
      targetToken: t1,
      now: NOW,
    });
    expect(res.queueStatus).toBe('CLOSED');
    expect(res.estimatedWaitMinutes).toBeNull();
    expect(res.reason).toMatch(/closed/i);
  });

  it('11, 12 & 13. excludes CANCELLED, COMPLETED, and NO_SHOW tokens from people ahead', () => {
    const tokens: EtaTokenInput[] = [
      makeTok('t1', 1, 'COMPLETED', '2026-12-17T04:00:00.000Z', '2026-12-17T04:10:00.000Z'),
      makeTok('t2', 2, 'CANCELLED'),
      makeTok('t3', 3, 'NO_SHOW'),
      makeTok('t4', 4, 'BOOKED'),
      makeTok('t5', 5, 'BOOKED'),
    ];

    const res = calculateQueueEta({
      queueId: QUEUE_ID,
      queueStatus: 'OPEN',
      tokens,
      fallbackServiceMinutes: 10,
      targetToken: tokens[4],
      now: NOW,
    });
    expect(res.tokensAhead).toBe(1); // Only t4 is ahead
  });

  it('14 & 15. blocks unauthorized citizen and unauthorized officer ETA requests', async () => {
    const event = {
      pathParameters: { tokenId: TOKEN_ID, queueId: QUEUE_ID },
    } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

    const citRes = await getCitizenTokenEtaHandler(event, {
      requireCitizen: async () => ({
        authUser: { userId: 's1', role: 'CITIZEN', groups: ['CITIZEN'] },
        dbUser: { id: 'cit-2' } as never,
      }),
      getCitizenTokenEta: vi
        .fn()
        .mockRejectedValue(new ForbiddenError('Not authorized')),
    });
    expect(citRes.statusCode).toBe(403);

    const offRes = await getOfficerQueueEtaHandler(event, {
      requireOfficer: async () => ({
        authUser: { userId: 's2', role: 'OFFICER', groups: ['OFFICER'] },
        dbUser: { id: 'off-2' } as never,
      }),
      getOfficerQueueEta: vi
        .fn()
        .mockRejectedValue(new ForbiddenError('Not authorized')),
    });
    expect(offRes.statusCode).toBe(403);
  });

  it('16 & 17. handles invalid/missing timestamps and prevents negative ETA', () => {
    const futureStart = new Date(NOW.getTime() + 5 * 60_000).toISOString();
    expect(computeRemainingServingMinutes({ servingAt: futureStart }, 10, NOW)).toBe(10);
    expect(computeRemainingServingMinutes({ servingAt: 'invalid-date' }, 10, NOW)).toBe(10);

    // Elapsed > average should clamp remaining to 0, never negative
    const longAgo = new Date(NOW.getTime() - 60 * 60_000).toISOString();
    expect(computeRemainingServingMinutes({ servingAt: longAgo }, 10, NOW)).toBe(0);
  });

  it('18. formats arrival range in Asia/Kolkata timezone', () => {
    const formatted = formatTimeIST(NOW); // 05:30 UTC == 11:00 AM IST
    expect(formatted.toLowerCase()).toContain('11:00');
  });
});
