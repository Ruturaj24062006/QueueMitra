import { describe, expect, it, vi } from 'vitest';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { handler as weatherHandler } from '../../backend/src/handlers/weather.js';
import {
  AmazonLocationTravelProvider,
  calculateWinterTravelAdjustment,
  computeLeaveByTimeIST,
} from '../../backend/src/location/travelTimeService.js';

function makeArrivalEvent(body: unknown): APIGatewayProxyEventV2 {
  return {
    version: '2.0',
    routeKey: 'POST /api/public/weather/arrival',
    rawPath: '/api/public/weather/arrival',
    rawQueryString: '',
    headers: {},
    body: JSON.stringify(body),
    isBase64Encoded: false,
    requestContext: {
      accountId: '123456789012',
      apiId: 'api-id',
      domainName: 'localhost',
      domainPrefix: 'localhost',
      http: {
        method: 'POST',
        path: '/api/public/weather/arrival',
        protocol: 'HTTP/1.1',
        sourceIp: '127.0.0.1',
        userAgent: 'vitest',
      },
      requestId: 'req-1',
      routeKey: 'POST /api/public/weather/arrival',
      stage: '$default',
      time: '',
      timeEpoch: Date.now(),
    },
  } as unknown as APIGatewayProxyEventV2;
}

const sampleEta = {
  queueId: 'q-1',
  queueStatus: 'OPEN' as const,
  businessDate: '2026-01-15',
  tokensAhead: 4,
  waitingCount: 4,
  currentlyServingTokenNumber: 1,
  averageServiceMinutes: 10,
  historicalSampleCount: 5,
  estimatedWaitMinutes: 40,
  estimatedWaitRangeMinutes: { min: 36, max: 48 },
  estimatedArrivalRange: { earliest: '11:06 AM', latest: '11:18 AM' },
  isProvisional: false,
  reason: 'Live ETA',
  calculatedAt: '2026-01-15T05:00:00.000Z',
};

describe('Step 11: Amazon Location Service Travel & Leave-By Intelligence', () => {
  it('computes Amazon Location travel time, 25% fog buffer, and IST leave-by time', async () => {
    const provider = new AmazonLocationTravelProvider('queuemitra-dev-route-calculator', {
      calculateRoute: vi.fn().mockResolvedValue({
        Summary: { Distance: 6.5, DurationSeconds: 960 }, // 16 min
      }),
    });

    const now = new Date('2026-01-15T05:00:00.000Z'); // 10:30 AM IST
    const travel = await calculateWinterTravelAdjustment({
      origin: { latitude: 28.6139, longitude: 77.209 },
      destination: { latitude: 28.65, longitude: 77.25 },
      isFoggy: true,
      provider,
      estimatedWaitMinMinutes: 36,
      now,
    });

    expect(travel.provider).toBe('amazon-location');
    expect(travel.baseTravelMinutes).toBe(16);
    expect(travel.fogBufferMinutes).toBe(4); // ceil(16 * 0.25)
    expect(travel.adjustedTravelMinutes).toBe(20);
    expect(travel.fogBufferApplied).toBe(true);
    // 10:30 AM IST + (36 - 20 = 16 min) = 10:46 AM IST
    expect(travel.leaveByTimeIST).toContain('10:46');
  });

  it('falls back to Haversine when Amazon Location API fails', async () => {
    const failingProvider = new AmazonLocationTravelProvider('queuemitra-dev-route-calculator', {
      calculateRoute: vi.fn().mockRejectedValue(new Error('Location service unavailable')),
    });

    const travel = await calculateWinterTravelAdjustment({
      origin: { latitude: 28.6139, longitude: 77.209 },
      destination: { latitude: 28.6639, longitude: 77.209 },
      isFoggy: false,
      provider: failingProvider,
      estimatedWaitMinMinutes: 36,
    });

    expect(travel.provider).toBe('haversine-fallback');
    expect(travel.baseTravelMinutes).toBeGreaterThanOrEqual(5);
    expect(travel.fogBufferMinutes).toBe(0);
  });

  it('returns null leaveByTimeIST when wait range is unavailable', () => {
    expect(computeLeaveByTimeIST(null, 15)).toBeNull();
  });

  it('handles missing citizen location and missing facility coordinates cleanly in weather handler', async () => {
    const weatherService = {
      getWeather: vi.fn().mockResolvedValue({
        provider: 'open-meteo',
        latitude: 28.65,
        longitude: 77.25,
        timezone: 'Asia/Kolkata' as const,
        observedAt: '2026-01-15T05:00:00.000Z',
        fetchedAt: '2026-01-15T05:00:00.000Z',
        temperatureC: 8,
        apparentTemperatureC: 6,
        precipitationMm: 0,
        precipitationProbability: 0,
        windSpeedKmh: 5,
        visibilityMeters: 600,
        weatherCode: 45,
        condition: 'Fog',
        category: 'FOG' as const,
        hourlyForecast: [],
      }),
    };

    // Missing citizen origin -> returns weather & recommendation, omits travel
    const noOriginRes = await weatherHandler(
      makeArrivalEvent({ eta: sampleEta, latitude: 28.65, longitude: 77.25 }),
      { weatherService }
    );
    expect(noOriginRes.statusCode).toBe(200);
    const noOriginBody = JSON.parse(noOriginRes.body as string);
    expect(noOriginBody.data.weatherAvailable).toBe(true);
    expect(noOriginBody.data.travel).toBeUndefined();

    // Missing facility coordinates -> falls back to queue ETA only, omits travel
    const noFacilityRes = await weatherHandler(
      makeArrivalEvent({
        eta: sampleEta,
        latitude: null,
        longitude: null,
        originLatitude: 28.61,
        originLongitude: 77.2,
      }),
      { weatherService }
    );
    expect(noFacilityRes.statusCode).toBe(200);
    const noFacilityBody = JSON.parse(noFacilityRes.body as string);
    expect(noFacilityBody.data.weatherAvailable).toBe(false);
    expect(noFacilityBody.data.travel).toBeUndefined();
  });
});
