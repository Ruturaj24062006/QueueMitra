import { describe, it, expect, vi } from 'vitest';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { computeArrivalRecommendation } from '../../backend/src/algorithms/arrival.js';
import type { EtaCalculationResult } from '../../backend/src/algorithms/eta.js';
import type { NormalizedWeather } from '../../backend/src/weather/weatherProvider.js';
import { getCitizenArrivalRecommendationHandler } from '../../backend/src/handlers/citizen.js';
import { getOfficerArrivalOverviewHandler } from '../../backend/src/handlers/officer.js';
import { ForbiddenError } from '../../backend/src/utils/errors.js';

const NOW = new Date('2026-12-17T05:30:00.000Z'); // 11:00 AM IST

function makeEta(overrides: Partial<EtaCalculationResult> = {}): EtaCalculationResult {
  return {
    tokenId: 'tok-1',
    queueId: 'q-1',
    queueStatus: 'OPEN',
    businessDate: '2026-12-17',
    tokensAhead: 3,
    waitingCount: 4,
    currentlyServingTokenNumber: 1,
    averageServiceMinutes: 10,
    historicalSampleCount: 5,
    estimatedWaitMinutes: 30,
    estimatedWaitRangeMinutes: { min: 24, max: 36 },
    estimatedArrivalRange: { earliest: '11:24 am', latest: '11:36 am' },
    isProvisional: false,
    reason: 'Estimate based on live queue progress.',
    calculatedAt: NOW.toISOString(),
    ...overrides,
  };
}

function makeWeather(overrides: Partial<NormalizedWeather> = {}): NormalizedWeather {
  return {
    provider: 'open-meteo',
    latitude: 31.1048,
    longitude: 77.1734,
    timezone: 'Asia/Kolkata',
    observedAt: '2026-12-17T11:00',
    fetchedAt: NOW.toISOString(),
    temperatureC: 16,
    apparentTemperatureC: 15,
    precipitationMm: 0,
    precipitationProbability: 10,
    windSpeedKmh: 8,
    visibilityMeters: 8000,
    weatherCode: 0,
    condition: 'Clear sky',
    category: 'CLEAR',
    hourlyForecast: [],
    ...overrides,
  };
}

describe('Step 11: Winter-Aware Arrival Intelligence', () => {
  it('keeps suggested arrival aligned with queue ETA under normal weather', () => {
    const rec = computeArrivalRecommendation({
      eta: makeEta(),
      weather: makeWeather(),
      hasFacilityCoordinates: true,
      now: NOW,
    });
    expect(rec.weatherAvailable).toBe(true);
    expect(rec.advisoryFlags).toEqual([]);
    expect(rec.suggestedArrivalWindow).toEqual({ earliest: '11:24 am', latest: '11:36 am' });
  });

  it('detects low apparent temperature, fog/poor visibility, rain, and strong wind', () => {
    const rec = computeArrivalRecommendation({
      eta: makeEta(),
      weather: makeWeather({
        apparentTemperatureC: 4,
        weatherCode: 45,
        condition: 'Foggy',
        category: 'FOG',
        visibilityMeters: 400,
        precipitationMm: 2.5,
        windSpeedKmh: 35,
      }),
      hasFacilityCoordinates: true,
      now: NOW,
    });

    expect(rec.advisoryFlags).toContain('LOW_VISIBILITY');
    expect(rec.advisoryFlags).toContain('PRECIPITATION');
    expect(rec.advisoryFlags).toContain('SEVERE_COLD');
    expect(rec.advisoryFlags).toContain('STRONG_WIND');
    // Suggested arrival adjusts modestly earlier without falsifying original queueEta
    expect(rec.queueEta.estimatedArrivalRange).toEqual({ earliest: '11:24 am', latest: '11:36 am' });
    expect(rec.suggestedArrivalWindow?.earliest).toContain('11:19');
  });

  it('falls back cleanly when weather data or facility coordinates are missing', () => {
    const noCoords = computeArrivalRecommendation({
      eta: makeEta(),
      weather: null,
      hasFacilityCoordinates: false,
      now: NOW,
    });
    expect(noCoords.weatherAvailable).toBe(false);
    expect(noCoords.suggestedArrivalWindow).toEqual({ earliest: '11:24 am', latest: '11:36 am' });
    expect(noCoords.reason).toMatch(/coordinates/i);

    const noWeather = computeArrivalRecommendation({
      eta: makeEta(),
      weather: null,
      hasFacilityCoordinates: true,
      now: NOW,
    });
    expect(noWeather.weatherAvailable).toBe(false);
    expect(noWeather.reason).toMatch(/temporarily unavailable/i);
  });

  it('does not produce misleading arrival windows for PAUSED or CLOSED queues', () => {
    const paused = computeArrivalRecommendation({
      eta: makeEta({
        queueStatus: 'PAUSED',
        estimatedWaitMinutes: null,
        estimatedWaitRangeMinutes: null,
        estimatedArrivalRange: null,
        reason: 'Queue is currently paused.',
      }),
      weather: makeWeather(),
      hasFacilityCoordinates: true,
      now: NOW,
    });
    expect(paused.suggestedArrivalWindow).toBeNull();

    const closed = computeArrivalRecommendation({
      eta: makeEta({
        queueStatus: 'CLOSED',
        estimatedWaitMinutes: null,
        estimatedWaitRangeMinutes: null,
        estimatedArrivalRange: null,
        reason: 'Queue is closed for today.',
      }),
      weather: makeWeather(),
      hasFacilityCoordinates: true,
      now: NOW,
    });
    expect(closed.suggestedArrivalWindow).toBeNull();
  });

  it('blocks unauthorized citizen and officer arrival requests', async () => {
    const event = {
      pathParameters: {
        tokenId: '770e8400-e29b-41d4-a716-446655440002',
        queueId: '660e8400-e29b-41d4-a716-446655440001',
      },
    } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

    const citRes = await getCitizenArrivalRecommendationHandler(event, {
      requireCitizen: async () => ({
        authUser: { userId: 's1', role: 'CITIZEN', groups: ['CITIZEN'] },
        dbUser: { id: 'c2' } as never,
      }),
      getCitizenArrivalRecommendation: vi
        .fn()
        .mockRejectedValue(new ForbiddenError('Not authorized')),
    });
    expect(citRes.statusCode).toBe(403);

    const offRes = await getOfficerArrivalOverviewHandler(event, {
      requireOfficer: async () => ({
        authUser: { userId: 's2', role: 'OFFICER', groups: ['OFFICER'] },
        dbUser: { id: 'o2' } as never,
      }),
      getOfficerArrivalOverview: vi
        .fn()
        .mockRejectedValue(new ForbiddenError('Not authorized')),
    });
    expect(offRes.statusCode).toBe(403);
  });
});
