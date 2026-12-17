export type WeatherConditionCategory =
  | 'CLEAR'
  | 'CLOUDY'
  | 'FOG'
  | 'RAIN'
  | 'SNOW'
  | 'STORM'
  | 'UNKNOWN';

export interface HourlyWeatherPoint {
  time: string;
  temperatureC: number | null;
  apparentTemperatureC: number | null;
  precipitationMm: number | null;
  precipitationProbability: number | null;
  windSpeedKmh: number | null;
  visibilityMeters: number | null;
  weatherCode: number | null;
  condition: string;
  category: WeatherConditionCategory;
}

export interface NormalizedWeather {
  provider: string;
  latitude: number;
  longitude: number;
  timezone: 'Asia/Kolkata';
  observedAt: string;
  fetchedAt: string;
  temperatureC: number | null;
  apparentTemperatureC: number | null;
  precipitationMm: number | null;
  precipitationProbability: number | null;
  windSpeedKmh: number | null;
  visibilityMeters: number | null;
  weatherCode: number | null;
  condition: string;
  category: WeatherConditionCategory;
  hourlyForecast: HourlyWeatherPoint[];
}

export interface WeatherProvider {
  readonly name: string;
  fetchWeather(latitude: number, longitude: number): Promise<NormalizedWeather>;
}

/**
 * Maps WMO Weather Interpretation Codes (Open-Meteo) into readable conditions.
 */
export function mapWmoWeatherCode(code: number | null | undefined): {
  condition: string;
  category: WeatherConditionCategory;
} {
  if (code === null || code === undefined || !Number.isFinite(code)) {
    return { condition: 'Unknown', category: 'UNKNOWN' };
  }

  if (code === 0) return { condition: 'Clear sky', category: 'CLEAR' };
  if (code === 1 || code === 2) return { condition: 'Partly cloudy', category: 'CLOUDY' };
  if (code === 3) return { condition: 'Overcast', category: 'CLOUDY' };
  if (code === 45 || code === 48) return { condition: 'Foggy', category: 'FOG' };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return { condition: 'Rain', category: 'RAIN' };
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { condition: 'Snow', category: 'SNOW' };
  }
  if (code >= 95 && code <= 99) {
    return { condition: 'Thunderstorm', category: 'STORM' };
  }

  return { condition: 'Cloudy', category: 'CLOUDY' };
}
