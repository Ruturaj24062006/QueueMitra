import { z } from 'zod';
import {
  mapWmoWeatherCode,
  type HourlyWeatherPoint,
  type NormalizedWeather,
  type WeatherProvider,
} from './weatherProvider.js';

const openMeteoResponseSchema = z.object({
  latitude: z.number(),
  longitude: z.number(),
  current: z
    .object({
      time: z.string().optional(),
      temperature_2m: z.number().nullable().optional(),
      apparent_temperature: z.number().nullable().optional(),
      precipitation: z.number().nullable().optional(),
      weather_code: z.number().nullable().optional(),
      wind_speed_10m: z.number().nullable().optional(),
    })
    .optional(),
  hourly: z
    .object({
      time: z.array(z.string()).default([]),
      temperature_2m: z.array(z.number().nullable()).optional(),
      apparent_temperature: z.array(z.number().nullable()).optional(),
      precipitation_probability: z.array(z.number().nullable()).optional(),
      precipitation: z.array(z.number().nullable()).optional(),
      weather_code: z.array(z.number().nullable()).optional(),
      wind_speed_10m: z.array(z.number().nullable()).optional(),
      visibility: z.array(z.number().nullable()).optional(),
    })
    .optional(),
});

export interface OpenMeteoOptions {
  baseUrl?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export class OpenMeteoProvider implements WeatherProvider {
  public readonly name = 'open-meteo';
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(options: OpenMeteoOptions = {}) {
    this.baseUrl = options.baseUrl ?? 'https://api.open-meteo.com/v1/forecast';
    this.timeoutMs = options.timeoutMs ?? 4000;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async fetchWeather(latitude: number, longitude: number): Promise<NormalizedWeather> {
    const url = new URL(this.baseUrl);
    url.searchParams.set('latitude', String(latitude));
    url.searchParams.set('longitude', String(longitude));
    url.searchParams.set(
      'current',
      'temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m'
    );
    url.searchParams.set(
      'hourly',
      'temperature_2m,apparent_temperature,precipitation_probability,precipitation,weather_code,wind_speed_10m,visibility'
    );
    url.searchParams.set('timezone', 'Asia/Kolkata');
    url.searchParams.set('forecast_days', '1');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchFn(url.toString(), {
        method: 'GET',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });

      if (!response.ok) {
        throw new Error(`Open-Meteo HTTP ${response.status}`);
      }

      const rawJson = await response.json();
      const parsed = openMeteoResponseSchema.safeParse(rawJson);
      if (!parsed.success) {
        throw new Error('Invalid Open-Meteo response schema');
      }

      const data = parsed.data;
      const hourly = data.hourly;
      const times = hourly?.time ?? [];

      const hourlyForecast: HourlyWeatherPoint[] = times.map((time, idx) => {
        const code = hourly?.weather_code?.[idx] ?? null;
        const mapped = mapWmoWeatherCode(code);
        return {
          time,
          temperatureC: hourly?.temperature_2m?.[idx] ?? null,
          apparentTemperatureC: hourly?.apparent_temperature?.[idx] ?? null,
          precipitationMm: hourly?.precipitation?.[idx] ?? null,
          precipitationProbability: hourly?.precipitation_probability?.[idx] ?? null,
          windSpeedKmh: hourly?.wind_speed_10m?.[idx] ?? null,
          visibilityMeters: hourly?.visibility?.[idx] ?? null,
          weatherCode: code,
          condition: mapped.condition,
          category: mapped.category,
        };
      });

      const currentCode = data.current?.weather_code ?? hourlyForecast[0]?.weatherCode ?? null;
      const currentMapped = mapWmoWeatherCode(currentCode);
      const nowIso = new Date().toISOString();

      return {
        provider: this.name,
        latitude: data.latitude,
        longitude: data.longitude,
        timezone: 'Asia/Kolkata',
        observedAt: data.current?.time ?? nowIso,
        fetchedAt: nowIso,
        temperatureC: data.current?.temperature_2m ?? null,
        apparentTemperatureC: data.current?.apparent_temperature ?? null,
        precipitationMm: data.current?.precipitation ?? null,
        precipitationProbability: hourlyForecast[0]?.precipitationProbability ?? null,
        windSpeedKmh: data.current?.wind_speed_10m ?? null,
        visibilityMeters: hourlyForecast[0]?.visibilityMeters ?? null,
        weatherCode: currentCode,
        condition: currentMapped.condition,
        category: currentMapped.category,
        hourlyForecast,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
