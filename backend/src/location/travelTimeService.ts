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

export async function calculateWinterTravelAdjustment(params: {
  origin: GeoCoordinates;
  destination: GeoCoordinates;
  isFoggy: boolean;
  provider?: TravelTimeProvider;
}): Promise<WinterTravelAdjustment> {
  const provider = params.provider ?? new HaversineTravelProvider();
  const base = await provider.estimateTravelTime(params.origin, params.destination);

  const fogBufferMinutes = params.isFoggy
    ? Math.max(1, Math.ceil(base.durationMinutes * FOG_TRAVEL_BUFFER_RATIO))
    : 0;

  return {
    distanceKm: base.distanceKm,
    baseTravelMinutes: base.durationMinutes,
    fogBufferMinutes,
    adjustedTravelMinutes: base.durationMinutes + fogBufferMinutes,
    fogBufferApplied: params.isFoggy,
    provider: base.provider,
  };
}
