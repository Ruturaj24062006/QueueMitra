import { logger } from '../utils/logger.js';
import { OpenMeteoProvider } from './openMeteoProvider.js';
import type { NormalizedWeather, WeatherProvider } from './weatherProvider.js';

export const DEFAULT_WEATHER_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

interface CacheEntry {
  weather: NormalizedWeather;
  expiresAtMs: number;
}

const weatherCache = new Map<string, CacheEntry>();

export function isValidCoordinate(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function isValidCoordinates(
  latitude: number | null | undefined,
  longitude: number | null | undefined
): boolean {
  return (
    isValidCoordinate(latitude) &&
    isValidCoordinate(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

function buildCacheKey(latitude: number, longitude: number): string {
  return `${latitude.toFixed(3)},${longitude.toFixed(3)}`;
}

export function clearWeatherCache(): void {
  weatherCache.clear();
}

export interface WeatherServiceOptions {
  provider?: WeatherProvider;
  cacheTtlMs?: number;
  nowFn?: () => number;
}

export class WeatherService {
  private readonly provider: WeatherProvider;
  private readonly cacheTtlMs: number;
  private readonly nowFn: () => number;

  constructor(options: WeatherServiceOptions = {}) {
    this.provider = options.provider ?? new OpenMeteoProvider();
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_WEATHER_CACHE_TTL_MS;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  async getWeather(
    latitude: number | null | undefined,
    longitude: number | null | undefined
  ): Promise<NormalizedWeather | null> {
    if (!isValidCoordinate(latitude) || !isValidCoordinate(longitude) || !isValidCoordinates(latitude, longitude)) {
      return null;
    }

    const key = buildCacheKey(latitude, longitude);
    const now = this.nowFn();
    const cached = weatherCache.get(key);

    if (cached && cached.expiresAtMs > now) {
      return cached.weather;
    }

    try {
      const weather = await this.provider.fetchWeather(latitude, longitude);
      weatherCache.set(key, {
        weather,
        expiresAtMs: now + this.cacheTtlMs,
      });
      return weather;
    } catch (err) {
      logger.warn('Weather provider lookup failed; falling back to queue ETA only', {
        provider: this.provider.name,
        errorMessage: err instanceof Error ? err.message : 'Unknown weather error',
      });
      return null;
    }
  }
}

export const defaultWeatherService = new WeatherService();
