import { describe, it, expect, vi, beforeEach } from 'vitest';
import { OpenMeteoProvider } from '../../backend/src/weather/openMeteoProvider.js';
import { mapWmoWeatherCode } from '../../backend/src/weather/weatherProvider.js';
import {
  clearWeatherCache,
  WeatherService,
} from '../../backend/src/weather/weatherService.js';

describe('Step 11: Weather Provider & Caching', () => {
  beforeEach(() => {
    clearWeatherCache();
  });

  it('maps WMO weather codes to readable conditions', () => {
    expect(mapWmoWeatherCode(0).category).toBe('CLEAR');
    expect(mapWmoWeatherCode(45).category).toBe('FOG');
    expect(mapWmoWeatherCode(61).category).toBe('RAIN');
    expect(mapWmoWeatherCode(95).category).toBe('STORM');
  });

  it('parses valid Open-Meteo response and handles missing optional fields', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        latitude: 31.1048,
        longitude: 77.1734,
        current: {
          time: '2026-12-17T11:00',
          temperature_2m: 9.5,
          apparent_temperature: 6.2,
          weather_code: 45,
        },
        hourly: {
          time: ['2026-12-17T11:00'],
          visibility: [400],
        },
      }),
    });

    const provider = new OpenMeteoProvider({ fetchFn: mockFetch as unknown as typeof fetch });
    const weather = await provider.fetchWeather(31.1048, 77.1734);

    expect(weather.condition).toBe('Foggy');
    expect(weather.apparentTemperatureC).toBe(6.2);
    expect(weather.visibilityMeters).toBe(400);
    expect(weather.windSpeedKmh).toBeNull();
  });

  it('rejects invalid provider response schema and handles HTTP/timeout errors safely', async () => {
    const badProvider = new OpenMeteoProvider({
      fetchFn: vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ invalid: true }),
      }) as unknown as typeof fetch,
    });
    await expect(badProvider.fetchWeather(31.1, 77.1)).rejects.toThrow(/Invalid Open-Meteo/);

    const timeoutProvider = new OpenMeteoProvider({
      timeoutMs: 10,
      fetchFn: vi.fn().mockRejectedValue(new Error('AbortError')) as unknown as typeof fetch,
    });
    const svc = new WeatherService({ provider: timeoutProvider });
    expect(await svc.getWeather(31.1, 77.1)).toBeNull();
  });

  it('returns null for invalid coordinates without calling provider', async () => {
    const fetchSpy = vi.fn();
    const svc = new WeatherService({
      provider: { name: 'mock', fetchWeather: fetchSpy },
    });

    expect(await svc.getWeather(95, 77)).toBeNull();
    expect(await svc.getWeather(null, 77)).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('caches weather for 10 minutes and refetches after expiration', async () => {
    let now = 1_000_000;
    const fetchWeather = vi.fn().mockResolvedValue({
      provider: 'mock',
      latitude: 31.1,
      longitude: 77.1,
      timezone: 'Asia/Kolkata',
      observedAt: '2026-12-17T11:00',
      fetchedAt: '2026-12-17T05:30:00.000Z',
      temperatureC: 12,
      apparentTemperatureC: 10,
      precipitationMm: 0,
      precipitationProbability: 10,
      windSpeedKmh: 8,
      visibilityMeters: 5000,
      weatherCode: 0,
      condition: 'Clear sky',
      category: 'CLEAR',
      hourlyForecast: [],
    });

    const svc = new WeatherService({
      provider: { name: 'mock', fetchWeather },
      cacheTtlMs: 600_000,
      nowFn: () => now,
    });

    await svc.getWeather(31.1, 77.1);
    await svc.getWeather(31.1, 77.1);
    expect(fetchWeather).toHaveBeenCalledTimes(1);

    // Advance past 10 minutes
    now += 600_001;
    await svc.getWeather(31.1, 77.1);
    expect(fetchWeather).toHaveBeenCalledTimes(2);
  });
});
