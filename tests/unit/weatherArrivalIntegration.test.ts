import { describe, it, expect, vi } from 'vitest';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { handler as weatherHandler } from '../../backend/src/handlers/weather.js';
import type { EtaCalculationResult } from '../../backend/src/algorithms/eta.js';
import type { NormalizedWeather } from '../../backend/src/weather/weatherProvider.js';

const NOW = new Date('2026-12-17T05:30:00.000Z');

function sampleEta(overrides: Partial<EtaCalculationResult> = {}): EtaCalculationResult {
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

function sampleWeather(): NormalizedWeather {
  return {
    provider: 'open-meteo',
    latitude: 31.1048,
    longitude: 77.1734,
    timezone: 'Asia/Kolkata',
    observedAt: '2026-12-17T11:00',
    fetchedAt: NOW.toISOString(),
    temperatureC: 8,
    apparentTemperatureC: 5,
    precipitationMm: 0,
    precipitationProbability: 10,
    windSpeedKmh: 12,
    visibilityMeters: 500,
    weatherCode: 45,
    condition: 'Foggy',
    category: 'FOG',
    hourlyForecast: [],
  };
}

function makePostArrivalEvent(body: unknown): APIGatewayProxyEventV2 {
  return {
    rawPath: '/api/public/weather/arrival',
    body: JSON.stringify(body),
    requestContext: {
      http: { method: 'POST', path: '/api/public/weather/arrival' },
    },
  } as unknown as APIGatewayProxyEventV2;
}

describe('Step 11.1: WeatherFunction Arrival Integration', () => {
  it('combines valid queue ETA and server-fetched weather into arrival recommendation', async () => {
    const getWeather = vi.fn().mockResolvedValue(sampleWeather());
    const res = await weatherHandler(
      makePostArrivalEvent({
        eta: sampleEta(),
        latitude: 31.1048,
        longitude: 77.1734,
      }),
      { weatherService: { getWeather } }
    );

    expect(res.statusCode).toBe(200);
    expect(getWeather).toHaveBeenCalledWith(31.1048, 77.1734);
    const body = JSON.parse(res.body ?? '{}');
    expect(body.data.weatherAvailable).toBe(true);
    expect(body.data.weather.condition).toBe('Foggy');
    expect(body.data.advisoryFlags).toContain('LOW_VISIBILITY');
    expect(body.data.queueEta.estimatedArrivalRange).toEqual({
      earliest: '11:24 am',
      latest: '11:36 am',
    });
  });

  it('falls back cleanly when weather is unavailable or facility coordinates are missing', async () => {
    const unavailableRes = await weatherHandler(
      makePostArrivalEvent({
        eta: sampleEta(),
        latitude: 31.1048,
        longitude: 77.1734,
      }),
      { weatherService: { getWeather: vi.fn().mockResolvedValue(null) } }
    );
    expect(unavailableRes.statusCode).toBe(200);
    const unavailBody = JSON.parse(unavailableRes.body ?? '{}');
    expect(unavailBody.data.weatherAvailable).toBe(false);
    expect(unavailBody.data.suggestedArrivalWindow).toEqual({
      earliest: '11:24 am',
      latest: '11:36 am',
    });

    const getWeatherSpy = vi.fn();
    const missingCoordsRes = await weatherHandler(
      makePostArrivalEvent({
        eta: sampleEta(),
        latitude: null,
        longitude: null,
      }),
      { weatherService: { getWeather: getWeatherSpy } }
    );
    expect(missingCoordsRes.statusCode).toBe(200);
    expect(getWeatherSpy).not.toHaveBeenCalled();
    expect(JSON.parse(missingCoordsRes.body ?? '{}').data.weatherAvailable).toBe(false);
  });

  it('handles PAUSED and CLOSED queues without inventing arrival windows', async () => {
    const getWeather = vi.fn().mockResolvedValue(sampleWeather());

    const pausedRes = await weatherHandler(
      makePostArrivalEvent({
        eta: sampleEta({
          queueStatus: 'PAUSED',
          estimatedWaitMinutes: null,
          estimatedWaitRangeMinutes: null,
          estimatedArrivalRange: null,
          reason: 'Queue is paused.',
        }),
        latitude: 31.1048,
        longitude: 77.1734,
      }),
      { weatherService: { getWeather } }
    );
    expect(JSON.parse(pausedRes.body ?? '{}').data.suggestedArrivalWindow).toBeNull();

    const closedRes = await weatherHandler(
      makePostArrivalEvent({
        eta: sampleEta({
          queueStatus: 'CLOSED',
          estimatedWaitMinutes: null,
          estimatedWaitRangeMinutes: null,
          estimatedArrivalRange: null,
          reason: 'Queue is closed.',
        }),
        latitude: 31.1048,
        longitude: 77.1734,
      }),
      { weatherService: { getWeather } }
    );
    expect(JSON.parse(closedRes.body ?? '{}').data.suggestedArrivalWindow).toBeNull();
  });

  it('returns 503 on GET /api/public/weather when weather provider fails', async () => {
    const res = await weatherHandler(
      {
        rawPath: '/api/public/weather',
        queryStringParameters: { lat: '31.1', lon: '77.1' },
        requestContext: { http: { method: 'GET', path: '/api/public/weather' } },
      } as unknown as APIGatewayProxyEventV2,
      { weatherService: { getWeather: vi.fn().mockResolvedValue(null) } }
    );
    expect(res.statusCode).toBe(503);
  });
});
