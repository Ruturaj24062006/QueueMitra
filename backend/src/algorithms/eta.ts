import type { QueueStatus, TokenStatus } from '../types.js';
import { getBusinessDateIST } from '../utils/date.js';

export const DEFAULT_MIN_HISTORICAL_SAMPLES = 3;
export const DEFAULT_FALLBACK_SERVICE_MINUTES = 10;
export const DEFAULT_UNCERTAINTY_RATIO = 0.2;

export interface EtaTokenInput {
  id: string;
  tokenNumber: number;
  queuePosition?: number;
  status: TokenStatus;
  servingAt: string | null;
  completedAt: string | null;
}

export interface EtaRangeMinutes {
  min: number;
  max: number;
}

export interface EtaArrivalRange {
  earliest: string;
  latest: string;
}

export interface EtaCalculationResult {
  tokenId?: string;
  queueId: string;
  queueStatus: QueueStatus;
  businessDate: string;
  tokensAhead: number;
  waitingCount: number;
  currentlyServingTokenNumber: number | null;
  averageServiceMinutes: number;
  historicalSampleCount: number;
  estimatedWaitMinutes: number | null;
  estimatedWaitRangeMinutes: EtaRangeMinutes | null;
  estimatedArrivalRange: EtaArrivalRange | null;
  delayMinutes?: number;
  isProvisional: boolean;
  reason: string;
  calculatedAt: string;
}

export interface CalculateEtaParams {
  queueId: string;
  queueStatus: QueueStatus;
  tokens: readonly EtaTokenInput[];
  fallbackServiceMinutes: number;
  delayMinutes?: number;
  targetToken?: {
    id: string;
    tokenNumber: number;
    queuePosition?: number;
    status: TokenStatus;
  };
  now?: Date;
  minHistoricalSamples?: number;
}

export function formatTimeIST(date: Date): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function computeAverageServiceMinutes(
  completedTokens: readonly Pick<EtaTokenInput, 'servingAt' | 'completedAt'>[],
  fallbackServiceMinutes: number,
  minSamples = DEFAULT_MIN_HISTORICAL_SAMPLES
): { averageMinutes: number; sampleCount: number; isProvisional: boolean } {
  const validDurationsMinutes: number[] = [];

  for (const token of completedTokens) {
    if (!token.servingAt || !token.completedAt) continue;
    const startMs = new Date(token.servingAt).getTime();
    const endMs = new Date(token.completedAt).getTime();
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      continue;
    }
    const minutes = (endMs - startMs) / 60_000;
    if (minutes > 0 && minutes <= 480) {
      validDurationsMinutes.push(minutes);
    }
  }

  if (validDurationsMinutes.length >= minSamples) {
    const sum = validDurationsMinutes.reduce((acc, v) => acc + v, 0);
    const avg = Math.max(1, Math.round((sum / validDurationsMinutes.length) * 10) / 10);
    return {
      averageMinutes: avg,
      sampleCount: validDurationsMinutes.length,
      isProvisional: false,
    };
  }

  const safeFallback =
    Number.isFinite(fallbackServiceMinutes) && fallbackServiceMinutes > 0
      ? fallbackServiceMinutes
      : DEFAULT_FALLBACK_SERVICE_MINUTES;

  return {
    averageMinutes: safeFallback,
    sampleCount: validDurationsMinutes.length,
    isProvisional: true,
  };
}

export function computeRemainingServingMinutes(
  servingToken: Pick<EtaTokenInput, 'servingAt'> | null,
  averageServiceMinutes: number,
  now: Date
): number {
  if (!servingToken) {
    return 0;
  }

  if (!servingToken.servingAt) {
    return Math.max(0, averageServiceMinutes);
  }

  const startMs = new Date(servingToken.servingAt).getTime();
  if (Number.isNaN(startMs)) {
    return Math.max(0, averageServiceMinutes);
  }

  const elapsedMs = now.getTime() - startMs;
  if (elapsedMs < 0) {
    return Math.max(0, averageServiceMinutes);
  }

  const remaining = Math.max(0, averageServiceMinutes - elapsedMs / 60_000);
  return Math.round(remaining * 10) / 10;
}

export function calculateQueueEta(params: CalculateEtaParams): EtaCalculationResult {
  const now = params.now ?? new Date();
  const calculatedAt = now.toISOString();
  const businessDate = getBusinessDateIST(now);
  const minSamples = params.minHistoricalSamples ?? DEFAULT_MIN_HISTORICAL_SAMPLES;

  const completedTokens = params.tokens.filter((t) => t.status === 'COMPLETED');
  const { averageMinutes, sampleCount, isProvisional } = computeAverageServiceMinutes(
    completedTokens,
    params.fallbackServiceMinutes,
    minSamples
  );

  const servingToken = params.tokens.find((t) => t.status === 'SERVING') ?? null;
  const orderOf = (t: { tokenNumber: number; queuePosition?: number }) =>
    t.queuePosition ?? t.tokenNumber;

  const waitingTokens = params.tokens
    .filter((t) => t.status === 'BOOKED' || t.status === 'ARRIVED')
    .sort((a, b) => orderOf(a) - orderOf(b) || a.tokenNumber - b.tokenNumber);

  const target = params.targetToken;
  const targetOrder = target ? orderOf(target) : 0;
  const tokensAhead = target
    ? waitingTokens.filter(
        (t) =>
          t.id !== target.id &&
          (orderOf(t) < targetOrder ||
            (orderOf(t) === targetOrder && t.tokenNumber < target.tokenNumber))
      ).length
    : 0;

  const delayMinutes = Math.max(0, Math.round(params.delayMinutes ?? 0));

  const baseResult = {
    ...(target ? { tokenId: target.id } : {}),
    queueId: params.queueId,
    queueStatus: params.queueStatus,
    businessDate,
    tokensAhead,
    waitingCount: waitingTokens.length,
    currentlyServingTokenNumber: servingToken ? servingToken.tokenNumber : null,
    averageServiceMinutes: averageMinutes,
    historicalSampleCount: sampleCount,
    ...(delayMinutes > 0 ? { delayMinutes } : {}),
    calculatedAt,
  };

  if (params.queueStatus === 'PAUSED') {
    return {
      ...baseResult,
      estimatedWaitMinutes: null,
      estimatedWaitRangeMinutes: null,
      estimatedArrivalRange: null,
      isProvisional: true,
      reason: 'Queue is currently paused. ETA is temporarily unavailable until service resumes.',
    };
  }

  if (params.queueStatus === 'CLOSED') {
    return {
      ...baseResult,
      tokensAhead: 0,
      estimatedWaitMinutes: null,
      estimatedWaitRangeMinutes: null,
      estimatedArrivalRange: null,
      isProvisional: true,
      reason: 'Queue is closed for today.',
    };
  }

  if (target) {
    if (target.status === 'SERVING') {
      return {
        ...baseResult,
        tokensAhead: 0,
        estimatedWaitMinutes: 0,
        estimatedWaitRangeMinutes: { min: 0, max: 0 },
        estimatedArrivalRange: null,
        isProvisional: false,
        reason: 'Your token is currently being served.',
      };
    }

    if (
      target.status === 'COMPLETED' ||
      target.status === 'CANCELLED' ||
      target.status === 'NO_SHOW'
    ) {
      return {
        ...baseResult,
        tokensAhead: 0,
        estimatedWaitMinutes: null,
        estimatedWaitRangeMinutes: null,
        estimatedArrivalRange: null,
        isProvisional: false,
        reason: `Token is ${target.status.toLowerCase().replace('_', ' ')}.`,
      };
    }
  }

  // For OPEN queue:
  // If targetToken is provided: wait = currentServingRemaining + (tokensAhead * averageMinutes)
  // If officer queue-level ETA (no targetToken): wait for next eligible token = currentServingRemaining
  const currentServingRemaining =
    servingToken && (!target || servingToken.id !== target.id)
      ? computeRemainingServingMinutes(servingToken, averageMinutes, now)
      : 0;

  const rawWait = Math.max(
    0,
    delayMinutes + currentServingRemaining + tokensAhead * averageMinutes
  );
  const estimatedWaitMinutes = Math.round(rawWait);

  const margin =
    estimatedWaitMinutes === 0
      ? 0
      : Math.max(2, Math.round(estimatedWaitMinutes * DEFAULT_UNCERTAINTY_RATIO));

  const minWait = Math.max(0, estimatedWaitMinutes - margin);
  const maxWait = estimatedWaitMinutes + margin;

  const earliestDate = new Date(now.getTime() + minWait * 60_000);
  const latestDate = new Date(now.getTime() + maxWait * 60_000);

  let reason: string;
  if (tokensAhead === 0 && !servingToken) {
    reason = target
      ? 'You are next in line. No tokens are currently ahead of you.'
      : waitingTokens.length === 0
        ? 'No waiting tokens in the queue.'
        : 'Counter is ready for the next waiting token.';
  } else if (isProvisional) {
    reason = 'Provisional estimate using configured service duration due to limited completed samples today.';
  } else {
    reason = 'Estimate based on live queue progress and recent completed service durations.';
  }

  return {
    ...baseResult,
    estimatedWaitMinutes,
    estimatedWaitRangeMinutes: { min: minWait, max: maxWait },
    estimatedArrivalRange: {
      earliest: formatTimeIST(earliestDate),
      latest: formatTimeIST(latestDate),
    },
    isProvisional,
    reason,
  };
}
