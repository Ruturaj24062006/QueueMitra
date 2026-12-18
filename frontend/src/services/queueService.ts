import { apiClient } from './api';
import type { ApiEnvelope } from '../types/auth';
import type { QueueDashboardData, QueueRecord, TokenRecord } from '../types/queue';
import {
  enrichArrivalWithWeather,
  type ArrivalRecommendation,
  type TokenEta,
} from './citizenService';

export const queueService = {
  async openTodayQueue(serviceId: string): Promise<QueueRecord> {
    const res = await apiClient.post<ApiEnvelope<QueueRecord>>(
      `/api/officer/services/${serviceId}/queue/open`
    );
    return res.data.data;
  },

  async getTodayQueue(serviceId: string): Promise<QueueDashboardData> {
    const res = await apiClient.get<ApiEnvelope<QueueDashboardData>>(
      `/api/officer/services/${serviceId}/queue/today`
    );
    return res.data.data;
  },

  async pauseQueue(queueId: string): Promise<QueueRecord> {
    const res = await apiClient.post<ApiEnvelope<QueueRecord>>(
      `/api/officer/queues/${queueId}/pause`
    );
    return res.data.data;
  },

  async resumeQueue(queueId: string): Promise<QueueRecord> {
    const res = await apiClient.post<ApiEnvelope<QueueRecord>>(
      `/api/officer/queues/${queueId}/resume`
    );
    return res.data.data;
  },

  async closeQueue(queueId: string): Promise<QueueRecord> {
    const res = await apiClient.post<ApiEnvelope<QueueRecord>>(
      `/api/officer/queues/${queueId}/close`
    );
    return res.data.data;
  },

  async callNext(queueId: string): Promise<{ calledToken: TokenRecord | null }> {
    const res = await apiClient.post<ApiEnvelope<{ calledToken: TokenRecord | null }>>(
      `/api/officer/queues/${queueId}/call-next`
    );
    return res.data.data;
  },

  async listTokens(queueId: string): Promise<TokenRecord[]> {
    const res = await apiClient.get<ApiEnvelope<{ tokens: TokenRecord[] }>>(
      `/api/officer/queues/${queueId}/tokens`
    );
    return res.data.data.tokens;
  },

  async arriveToken(queueId: string, tokenId: string): Promise<TokenRecord> {
    const res = await apiClient.post<ApiEnvelope<TokenRecord>>(
      `/api/officer/queues/${queueId}/tokens/${tokenId}/arrive`
    );
    return res.data.data;
  },

  async startToken(queueId: string, tokenId: string): Promise<TokenRecord> {
    const res = await apiClient.post<ApiEnvelope<TokenRecord>>(
      `/api/officer/queues/${queueId}/tokens/${tokenId}/start`
    );
    return res.data.data;
  },

  async completeToken(queueId: string, tokenId: string): Promise<TokenRecord> {
    const res = await apiClient.post<ApiEnvelope<TokenRecord>>(
      `/api/officer/queues/${queueId}/tokens/${tokenId}/complete`
    );
    return res.data.data;
  },

  async noShowToken(queueId: string, tokenId: string): Promise<TokenRecord> {
    const res = await apiClient.post<ApiEnvelope<TokenRecord>>(
      `/api/officer/queues/${queueId}/tokens/${tokenId}/no-show`
    );
    return res.data.data;
  },

  async getQueueEta(queueId: string): Promise<TokenEta> {
    const res = await apiClient.get<ApiEnvelope<TokenEta>>(
      `/api/officer/queues/${queueId}/eta`
    );
    return res.data.data;
  },

  async getArrivalOverview(queueId: string): Promise<ArrivalRecommendation> {
    const res = await apiClient.get<ApiEnvelope<ArrivalRecommendation>>(
      `/api/officer/queues/${queueId}/arrival-overview`
    );
    return enrichArrivalWithWeather(res.data.data);
  },

  async setQueueDelay(queueId: string, delayMinutes: number): Promise<QueueRecord> {
    const res = await apiClient.post<ApiEnvelope<QueueRecord>>(
      `/api/officer/queues/${queueId}/delay`,
      { delayMinutes }
    );
    return res.data.data;
  },

  async issueWalkInToken(
    queueId: string,
    payload?: { citizenName?: string; phone?: string }
  ): Promise<TokenRecord> {
    const res = await apiClient.post<ApiEnvelope<TokenRecord>>(
      `/api/officer/queues/${queueId}/walk-in`,
      payload ?? {}
    );
    return res.data.data;
  },
};
