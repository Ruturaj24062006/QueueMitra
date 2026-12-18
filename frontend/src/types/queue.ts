export type QueueStatus = 'OPEN' | 'PAUSED' | 'CLOSED';

export type TokenStatus =
  | 'BOOKED'
  | 'ARRIVED'
  | 'SERVING'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_SHOW';

export interface QueueRecord {
  id: string;
  serviceId: string;
  queueDate: string;
  status: QueueStatus;
  currentTokenNumber: number;
  nextTokenNumber: number;
  delayMinutes?: number;
}

export interface TokenRecord {
  id: string;
  queueId: string;
  facilityId: string;
  serviceId: string;
  citizenUserId: string | null;
  citizenName?: string;
  isWalkIn?: boolean;
  walkInName?: string | null;
  walkInPhone?: string | null;
  queuePosition?: number;
  tokenNumber: number;
  status: TokenStatus;
  bookedAt: string;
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
