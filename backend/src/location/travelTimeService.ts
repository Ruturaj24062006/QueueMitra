import { CalculateRouteCommand, LocationClient } from '@aws-sdk/client-location';
import { formatTimeIST } from '../algorithms/eta.js';
import { DEFAULT_AWS_REGION } from '../config/env.js';

export interface GeoCoordinates {
  latitude: number;
  longitude: number;
}

export interface TravelTimeEstimate {
  distanceKm: number;
  durationMinutes: number;
  provider: 'amazon-location' | 'haversine-fallback';
}

export interface WinterTravelAdjustment {
  distanceKm: number;
  baseTravelMinutes: number;
  fogBufferMinutes: number;
  adjustedTravelMinutes: number;
  fogBufferApplied: boolean;
  provider: 'amazon-location' | 'haversine-fallback';
  leaveByTimeIST?: string | null;
}

export interface TravelTimeProvider {
  estimateTravelTime(
    origin: GeoCoordinates,
    destination: GeoCoordinates
  ): Promise<TravelTimeEstimate>;
}

const EARTH_RADIUS_KM = 6371;
const URBAN_SPEED_KMH = 25;
export const FOG_TRAVEL_BUFFER_RATIO = 0.25;

export function calculateHaversineKm(a: GeoCoordinates, b: GeoCoordinates): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);

  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h =
    sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLon * sinLon;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export class HaversineTravelProvider implements TravelTimeProvider {
  async estimateTravelTime(
    origin: GeoCoordinates,
    destination: GeoCoordinates
  ): Promise<TravelTimeEstimate> {
    const distanceKm = Number(calculateHaversineKm(origin, destination).toFixed(2));
    const durationMinutes = Math.max(5, Math.round((distanceKm / URBAN_SPEED_KMH) * 60));
    return {
      distanceKm,
      durationMinutes,
      provider: 'haversine-fallback',
    };
  }
}

export interface AmazonLocationRouteClient {
  calculateRoute(params: {
    CalculatorName: string;
    DeparturePosition: [number, number];
    DestinationPosition: [number, number];
    TravelMode: 'Car';
  }): Promise<{
    Summary?: { Distance?: number; DurationSeconds?: number };
  }>;
}

export class AmazonLocationTravelProvider implements TravelTimeProvider {
  private readonly fallback = new HaversineTravelProvider();

  constructor(
    private readonly calculatorName: string,
    private readonly client: AmazonLocationRouteClient
  ) {}

  async estimateTravelTime(
    origin: GeoCoordinates,
    destination: GeoCoordinates
  ): Promise<TravelTimeEstimate> {
    try {
      const response = await this.client.calculateRoute({
        CalculatorName: this.calculatorName,
        DeparturePosition: [origin.longitude, origin.latitude],
        DestinationPosition: [destination.longitude, destination.latitude],
        TravelMode: 'Car',
      });

      const distanceKm = response.Summary?.Distance;
      const durationSeconds = response.Summary?.DurationSeconds;
      if (
        typeof distanceKm === 'number' &&
        Number.isFinite(distanceKm) &&
        typeof durationSeconds === 'number' &&
        Number.isFinite(durationSeconds)
      ) {
        return {
          distanceKm: Number(distanceKm.toFixed(2)),
          durationMinutes: Math.max(3, Math.round(durationSeconds / 60)),
          provider: 'amazon-location',
        };
      }
    } catch {
      // Fall back gracefully to Haversine estimation when Location Service is unavailable
    }

    return this.fallback.estimateTravelTime(origin, destination);
  }
}

export function createDefaultTravelTimeProvider(
  calculatorName = process.env.LOCATION_ROUTE_CALCULATOR_NAME?.trim(),
  region = process.env.AWS_REGION ?? DEFAULT_AWS_REGION
): TravelTimeProvider {
  if (!calculatorName) {
    return new HaversineTravelProvider();
  }
  const sdkClient = new LocationClient({ region, maxAttempts: 2 });
  return new AmazonLocationTravelProvider(calculatorName, {
    calculateRoute: (params) => sdkClient.send(new CalculateRouteCommand(params)),
  });
}

export function computeLeaveByTimeIST(
  estimatedWaitMinMinutes: number | null | undefined,
  adjustedTravelMinutes: number,
  now: Date = new Date()
): string | null {
  if (typeof estimatedWaitMinMinutes !== 'number' || !Number.isFinite(estimatedWaitMinMinutes)) {
    return null;
  }
  const leaveInMinutes = Math.max(0, estimatedWaitMinMinutes - adjustedTravelMinutes);
  return formatTimeIST(new Date(now.getTime() + leaveInMinutes * 60_000));
}

export async function calculateWinterTravelAdjustment(params: {
  origin: GeoCoordinates;
  destination: GeoCoordinates;
  isFoggy: boolean;
  provider?: TravelTimeProvider;
  estimatedWaitMinMinutes?: number | null;
  now?: Date;
}): Promise<WinterTravelAdjustment> {
  const provider = params.provider ?? createDefaultTravelTimeProvider();
  const base = await provider.estimateTravelTime(params.origin, params.destination);

  const fogBufferMinutes = params.isFoggy
    ? Math.max(1, Math.ceil(base.durationMinutes * FOG_TRAVEL_BUFFER_RATIO))
    : 0;
  const adjustedTravelMinutes = base.durationMinutes + fogBufferMinutes;
  const leaveByTimeIST = computeLeaveByTimeIST(
    params.estimatedWaitMinMinutes,
    adjustedTravelMinutes,
    params.now
  );

  return {
    distanceKm: base.distanceKm,
    baseTravelMinutes: base.durationMinutes,
    fogBufferMinutes,
    adjustedTravelMinutes,
    fogBufferApplied: params.isFoggy,
    provider: base.provider,
    ...(leaveByTimeIST !== null ? { leaveByTimeIST } : {}),
  };
}
