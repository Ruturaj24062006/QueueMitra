import { calculateQueueEta, type EtaCalculationResult, type EtaTokenInput } from './eta.js';
import type { FacilityCategory, FacilityOperatingStatus, QueueStatus } from '../types.js';
import { isValidCoordinate, isValidCoordinates } from '../weather/weatherService.js';

const EARTH_RADIUS_KM = 6371;

export interface AlternativeCandidate {
  facilityId: string;
  facilityName: string;
  category: FacilityCategory;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  latitude: number | null;
  longitude: number | null;
  approvalStatus: string;
  operatingStatus: FacilityOperatingStatus;
  serviceId: string;
  serviceName: string;
  averageServiceMinutes: number;
  dailyCapacity: number;
  serviceActive: boolean;
  queueId: string | null;
  queueStatus: QueueStatus | null;
  nextTokenNumber: number;
  tokens: EtaTokenInput[];
}

export interface RankedAlternativeFacility {
  facilityId: string;
  facilityName: string;
  category: FacilityCategory;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  serviceId: string;
  serviceName: string;
  queueId: string;
  queueStatus: QueueStatus;
  approximateDistanceKm: number | null;
  distanceLabel: string;
  tokensAvailable: number;
  eta: EtaCalculationResult | null;
  explanations: string[];
  score: number;
}

export interface RankAlternativesParams {
  candidates: readonly AlternativeCandidate[];
  excludeFacilityId?: string;
  citizenLatitude?: number | null;
  citizenLongitude?: number | null;
  radiusKm?: number;
  limit?: number;
  now?: Date;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Computes approximate straight-line (Haversine) distance in kilometers.
 * Not road distance or travel duration.
 */
export function calculateHaversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 10) / 10;
}

export function rankAlternativeFacilities(params: RankAlternativesParams): {
  isDistanceBased: boolean;
  alternatives: RankedAlternativeFacility[];
} {
  const hasCitizenCoords =
    isValidCoordinate(params.citizenLatitude) &&
    isValidCoordinate(params.citizenLongitude) &&
    isValidCoordinates(params.citizenLatitude, params.citizenLongitude);

  const radiusKm = params.radiusKm ?? 25;
  const limit = Math.min(Math.max(params.limit ?? 5, 1), 20);
  const now = params.now ?? new Date();

  const ranked: RankedAlternativeFacility[] = [];

  for (const c of params.candidates) {
    if (params.excludeFacilityId && c.facilityId === params.excludeFacilityId) {
      continue;
    }
    if (c.approvalStatus !== 'APPROVED' || !c.serviceActive || c.operatingStatus !== 'OPEN') {
      continue;
    }
    if (!c.queueId || c.queueStatus !== 'OPEN') {
      continue;
    }

    const tokensAvailable = Math.max(0, c.dailyCapacity - c.nextTokenNumber + 1);
    if (tokensAvailable <= 0) {
      continue;
    }

    const hasFacilityCoords =
      isValidCoordinate(c.latitude) &&
      isValidCoordinate(c.longitude) &&
      isValidCoordinates(c.latitude, c.longitude);

    let distanceKm: number | null = null;
    if (hasCitizenCoords) {
      if (!hasFacilityCoords) {
        // Distance-based ranking requires reliable facility coordinates
        continue;
      }
      distanceKm = calculateHaversineDistanceKm(
        params.citizenLatitude as number,
        params.citizenLongitude as number,
        c.latitude as number,
        c.longitude as number
      );
      if (distanceKm > radiusKm) {
        continue;
      }
    }

    // Pass a prospective token at nextTokenNumber so calculateQueueEta() computes
    // current_serving_remaining + (tokens_ahead * average_service_minutes) in one place
    // without double-counting waiting citizens.
    const eta = calculateQueueEta({
      queueId: c.queueId,
      queueStatus: c.queueStatus,
      tokens: c.tokens,
      fallbackServiceMinutes: c.averageServiceMinutes,
      targetToken: {
        id: '__prospective__',
        tokenNumber: c.nextTokenNumber,
        status: 'BOOKED',
      },
      now,
    });

    const explanations: string[] = ['Tokens currently available'];
    let score: number;

    if (eta.estimatedWaitMinutes === null) {
      // Never interpret an unavailable ETA as 0; rank unknown waits last
      score = Number.MAX_SAFE_INTEGER;
      explanations.push('Queue ETA unavailable');
    } else {
      const waitMinutes = eta.estimatedWaitMinutes;
      // Product ranking heuristic: 1 km straight-line distance is weighted as 3 wait minutes
      // (not actual road travel time).
      score =
        distanceKm !== null ? Math.round((waitMinutes + distanceKm * 3) * 10) / 10 : waitMinutes;

      if (eta.estimatedWaitRangeMinutes) {
        explanations.push(
          `Estimated wait ${eta.estimatedWaitRangeMinutes.min}–${eta.estimatedWaitRangeMinutes.max} min`
        );
      } else {
        explanations.push(`Estimated wait ~${waitMinutes} min`);
      }
    }

    const distanceLabel =
      distanceKm !== null
        ? `~${distanceKm} km straight-line (approx.)`
        : 'Distance unavailable';
    explanations.push(distanceLabel);

    ranked.push({
      facilityId: c.facilityId,
      facilityName: c.facilityName,
      category: c.category,
      address: c.address,
      city: c.city,
      state: c.state,
      postalCode: c.postalCode,
      serviceId: c.serviceId,
      serviceName: c.serviceName,
      queueId: c.queueId,
      queueStatus: c.queueStatus,
      approximateDistanceKm: distanceKm,
      distanceLabel,
      tokensAvailable,
      eta,
      explanations,
      score,
    });
  }

  ranked.sort((a, b) => a.score - b.score);

  return {
    isDistanceBased: hasCitizenCoords,
    alternatives: ranked.slice(0, limit),
  };
}
