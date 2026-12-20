import { apiClient } from './api';
import type { ApiEnvelope } from '../types/auth';
import type { QueueStatus, TokenStatus } from '../types/queue';

export interface PublicQueueAvailability {
  queueId: string | null;
  serviceId: string;
  queueDate: string;
  status: QueueStatus;
  bookingAvailable: boolean;
  waitingTokensCount: number;
  currentTokenNumber: number;
  dailyCapacity: number;
}

export interface CitizenToken {
  id: string;
  queueId: string;
  facilityId: string;
  facilityName?: string;
  facilityCity?: string;
  serviceId: string;
  serviceName?: string;
  queueDate?: string;
  queueStatus?: QueueStatus;
  currentTokenNumber?: number;
  citizenUserId: string;
  tokenNumber: number;
  status: TokenStatus;
  bookedAt: string;
  cancelledAt: string | null;
  arrivedAt: string | null;
  servingAt: string | null;
  completedAt: string | null;
}

export interface TokenEta {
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
  estimatedWaitRangeMinutes: { min: number; max: number } | null;
  estimatedArrivalRange: { earliest: string; latest: string } | null;
  isProvisional: boolean;
  reason: string;
  calculatedAt: string;
}

export interface ArrivalWeatherSummary {
  condition: string;
  temperatureC: number | null;
  apparentTemperatureC: number | null;
  windSpeedKmh: number | null;
  visibilityMeters: number | null;
  precipitationMm: number | null;
  precipitationProbability: number | null;
  observedAt: string;
  fetchedAt: string;
}

export interface ArrivalRecommendation {
  queueEta: TokenEta;
  suggestedArrivalWindow: { earliest: string; latest: string } | null;
  weatherAvailable: boolean;
  weather: ArrivalWeatherSummary | null;
  advisory: string | null;
  advisoryFlags: string[];
  reason: string;
  isProvisional: boolean;
  lastWeatherUpdatedAt: string | null;
  facilityCoordinates?: {
    latitude: number | null;
    longitude: number | null;
  };
}

const cityCoordsCache = new Map<string, { latitude: number; longitude: number }>();

async function geocodeCityCoords(
  city?: string
): Promise<{ latitude: number; longitude: number } | null> {
  const clean = city?.trim();
  if (!clean) return null;
  const cacheKey = clean.toLowerCase();
  const cached = cityCoordsCache.get(cacheKey);
  if (cached) return cached;

  try {
    const res = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(clean)}&count=1&language=en&format=json`
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      results?: Array<{ latitude?: number; longitude?: number }>;
    };
    const first = data.results?.[0];
    if (
      first &&
      typeof first.latitude === 'number' &&
      typeof first.longitude === 'number'
    ) {
      const coords = { latitude: first.latitude, longitude: first.longitude };
      cityCoordsCache.set(cacheKey, coords);
      return coords;
    }
    return null;
  } catch {
    return null;
  }
}

export async function enrichArrivalWithWeather(
  base: ArrivalRecommendation,
  fallbackCity?: string
): Promise<ArrivalRecommendation> {
  let coords = base.facilityCoordinates;
  if (
    !coords ||
    typeof coords.latitude !== 'number' ||
    typeof coords.longitude !== 'number'
  ) {
    coords = (await geocodeCityCoords(fallbackCity)) ?? undefined;
  }

  if (
    !coords ||
    typeof coords.latitude !== 'number' ||
    typeof coords.longitude !== 'number'
  ) {
    return base;
  }

  try {
    const weatherRes = await apiClient.post<ApiEnvelope<ArrivalRecommendation>>(
      '/api/public/weather/arrival',
      {
        eta: base.queueEta,
        latitude: coords.latitude,
        longitude: coords.longitude,
      }
    );
    return {
      ...weatherRes.data.data,
      facilityCoordinates: weatherRes.data.data.facilityCoordinates ?? coords ?? undefined,
    };
  } catch {
    // Graceful fallback: return the original queue ETA with weatherAvailable: false
    return base;
  }
}

export const citizenService = {
  async getPublicQueueToday(serviceId: string): Promise<PublicQueueAvailability> {
    const res = await apiClient.get<ApiEnvelope<PublicQueueAvailability>>(
      `/api/public/services/${serviceId}/queue/today`
    );
    return res.data.data;
  },

  async bookToken(queueId: string, serviceId?: string): Promise<CitizenToken> {
    const res = await apiClient.post<ApiEnvelope<CitizenToken>>(
      `/api/citizen/queues/${queueId}/tokens`,
      serviceId ? { serviceId } : {}
    );
    return res.data.data;
  },

  async listMyTokens(): Promise<CitizenToken[]> {
    const res = await apiClient.get<ApiEnvelope<{ tokens: CitizenToken[] }>>(
      '/api/citizen/tokens'
    );
    return res.data.data.tokens;
  },

  async getMyToken(tokenId: string): Promise<CitizenToken> {
    const res = await apiClient.get<ApiEnvelope<CitizenToken>>(
      `/api/citizen/tokens/${tokenId}`
    );
    return res.data.data;
  },

  async cancelMyToken(tokenId: string): Promise<CitizenToken> {
    const res = await apiClient.post<ApiEnvelope<CitizenToken>>(
      `/api/citizen/tokens/${tokenId}/cancel`
    );
    return res.data.data;
  },

  async rejoinMyToken(tokenId: string): Promise<CitizenToken> {
    const res = await apiClient.post<ApiEnvelope<CitizenToken>>(
      `/api/citizen/tokens/${tokenId}/rejoin`
    );
    return res.data.data;
  },

  async getMyTokenEta(tokenId: string): Promise<TokenEta> {
    const res = await apiClient.get<ApiEnvelope<TokenEta>>(
      `/api/citizen/tokens/${tokenId}/eta`
    );
    return res.data.data;
  },

  async getMyArrivalRecommendation(
    tokenId: string,
    fallbackCity?: string
  ): Promise<ArrivalRecommendation> {
    const res = await apiClient.get<ApiEnvelope<ArrivalRecommendation>>(
      `/api/citizen/tokens/${tokenId}/arrival-recommendation`
    );
    return enrichArrivalWithWeather(res.data.data, fallbackCity);
  },
};
