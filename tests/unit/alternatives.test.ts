import { describe, it, expect, vi } from 'vitest';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import {
  calculateHaversineDistanceKm,
  rankAlternativeFacilities,
  type AlternativeCandidate,
} from '../../backend/src/algorithms/alternatives.js';
import { listAlternativeFacilitiesHandler } from '../../backend/src/handlers/public.js';

const NOW = new Date('2026-12-17T05:30:00.000Z');
const SERVICE_ID = '550e8400-e29b-41d4-a716-446655440000';

function makeCandidate(overrides: Partial<AlternativeCandidate> = {}): AlternativeCandidate {
  return {
    facilityId: 'fac-2',
    facilityName: 'Cedar Valley Clinic',
    category: 'HOSPITAL',
    address: '10 Cedar Rd',
    city: 'Shimla',
    state: 'HP',
    postalCode: '171001',
    latitude: 31.11,
    longitude: 77.18,
    approvalStatus: 'APPROVED',
    operatingStatus: 'OPEN',
    serviceId: 'svc-2',
    serviceName: 'General OPD',
    averageServiceMinutes: 10,
    dailyCapacity: 50,
    serviceActive: true,
    queueId: 'q-2',
    queueStatus: 'OPEN',
    nextTokenNumber: 2,
    tokens: [{ id: 't1', tokenNumber: 1, status: 'BOOKED', servingAt: null, completedAt: null }],
    ...overrides,
  };
}

describe('Step 13: Smart Alternative Facility Discovery', () => {
  it('calculates Haversine straight-line distance accurately', () => {
    // Same point -> 0 km
    expect(calculateHaversineDistanceKm(31.1048, 77.1734, 31.1048, 77.1734)).toBe(0);
    // Shimla to Chandigarh (~55-65 km straight-line)
    const dist = calculateHaversineDistanceKm(31.1048, 77.1734, 30.7333, 76.7794);
    expect(dist).toBeGreaterThan(45);
    expect(dist).toBeLessThan(70);
  });

  it('excludes unapproved, inactive, closed, full, and coordinate-less facilities when distance-based', () => {
    const candidates: AlternativeCandidate[] = [
      makeCandidate({ facilityId: 'valid-near', latitude: 31.106, longitude: 77.175 }),
      makeCandidate({ facilityId: 'unapproved', approvalStatus: 'PENDING' }),
      makeCandidate({ facilityId: 'inactive-svc', serviceActive: false }),
      makeCandidate({ facilityId: 'closed-fac', operatingStatus: 'CLOSED' }),
      makeCandidate({ facilityId: 'closed-q', queueStatus: 'CLOSED' }),
      makeCandidate({ facilityId: 'full-q', nextTokenNumber: 51, dailyCapacity: 50 }),
      makeCandidate({ facilityId: 'no-coords', latitude: null, longitude: null }),
    ];

    const result = rankAlternativeFacilities({
      candidates,
      citizenLatitude: 31.1048,
      citizenLongitude: 77.1734,
      radiusKm: 25,
      now: NOW,
    });

    expect(result.isDistanceBased).toBe(true);
    expect(result.alternatives).toHaveLength(1);
    expect(result.alternatives[0].facilityId).toBe('valid-near');
  });

  it('ranks nearby short-wait facility ahead of distant or crowded facility', () => {
    const nearShort = makeCandidate({
      facilityId: 'near-short',
      latitude: 31.106,
      longitude: 77.175,
      tokens: [],
    });
    const nearCrowded = makeCandidate({
      facilityId: 'near-crowded',
      latitude: 31.106,
      longitude: 77.175,
      nextTokenNumber: 11,
      tokens: Array.from({ length: 10 }, (_, i) => ({
        id: `t-${i}`,
        tokenNumber: i + 1,
        status: 'BOOKED' as const,
        servingAt: null,
        completedAt: null,
      })),
    });
    const farShort = makeCandidate({
      facilityId: 'far-short',
      latitude: 31.2,
      longitude: 77.25,
      tokens: [],
    });

    const result = rankAlternativeFacilities({
      candidates: [farShort, nearCrowded, nearShort],
      citizenLatitude: 31.1048,
      citizenLongitude: 77.1734,
      radiusKm: 50,
      now: NOW,
    });

    expect(result.alternatives.map((a) => a.facilityId)).toEqual([
      'near-short',
      'far-short',
      'near-crowded',
    ]);
    // Verify ETA is not double-counted: 10 waiting tokens * 10m = 100m (not 200m)
    const crowded = result.alternatives.find((a) => a.facilityId === 'near-crowded');
    expect(crowded?.eta?.estimatedWaitMinutes).toBe(100);
  });

  it('ranks closer facility first when waiting times are equal, and handles missing avg duration & unavailable queue', () => {
    const closer = makeCandidate({
      facilityId: 'closer',
      latitude: 31.106,
      longitude: 77.175,
      averageServiceMinutes: 0, // triggers safe 10m fallback
      tokens: [{ id: 't1', tokenNumber: 1, status: 'BOOKED', servingAt: null, completedAt: null }],
      nextTokenNumber: 2,
    });
    const farther = makeCandidate({
      facilityId: 'farther',
      latitude: 31.15,
      longitude: 77.22,
      averageServiceMinutes: 10,
      tokens: [{ id: 't2', tokenNumber: 1, status: 'BOOKED', servingAt: null, completedAt: null }],
      nextTokenNumber: 2,
    });
    const noQueue = makeCandidate({
      facilityId: 'no-queue',
      queueId: null,
      queueStatus: null,
    });

    const result = rankAlternativeFacilities({
      candidates: [farther, noQueue, closer],
      citizenLatitude: 31.1048,
      citizenLongitude: 77.1734,
      radiusKm: 25,
      now: NOW,
    });

    expect(result.alternatives.map((a) => a.facilityId)).toEqual(['closer', 'farther']);
    expect(result.alternatives[0].eta?.estimatedWaitMinutes).toBe(10);
  });

  it('supports manual city fallback without geolocation and labels distance unavailable', () => {
    const cand = makeCandidate({ latitude: null, longitude: null });
    const result = rankAlternativeFacilities({
      candidates: [cand],
      now: NOW,
    });

    expect(result.isDistanceBased).toBe(false);
    expect(result.alternatives).toHaveLength(1);
    expect(result.alternatives[0].approximateDistanceKm).toBeNull();
    expect(result.alternatives[0].distanceLabel).toBe('Distance unavailable');
  });

  it('validates coordinates and handles empty results in GET /api/public/facilities/alternatives', async () => {
    const badCoordsEvent = {
      queryStringParameters: {
        serviceId: SERVICE_ID,
        latitude: '95',
        longitude: '77',
      },
    } as unknown as APIGatewayProxyEventV2;

    const badRes = await listAlternativeFacilitiesHandler(badCoordsEvent);
    expect(badRes.statusCode).toBe(400);

    const emptyEvent = {
      queryStringParameters: {
        serviceId: SERVICE_ID,
        city: 'Shimla',
      },
    } as unknown as APIGatewayProxyEventV2;

    const emptyRes = await listAlternativeFacilitiesHandler(emptyEvent, {
      findAlternativeFacilities: vi.fn().mockResolvedValue({
        requestedServiceName: 'General OPD',
        isDistanceBased: false,
        alternatives: [],
      }),
    });
    expect(emptyRes.statusCode).toBe(200);
    expect(JSON.parse(emptyRes.body ?? '{}').data.alternatives).toEqual([]);
  });
});
