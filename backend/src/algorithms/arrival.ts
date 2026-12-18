import { formatTimeIST, type EtaArrivalRange, type EtaCalculationResult } from './eta.js';
import type { HourlyWeatherPoint, NormalizedWeather } from '../weather/weatherProvider.js';

export interface WinterArrivalThresholds {
  lowApparentTempC: number;
  veryLowApparentTempC: number;
  poorVisibilityMeters: number;
  rainPrecipitationMm: number;
  rainProbabilityPercent: number;
  strongWindKmh: number;
  adverseWeatherBufferMinutes: number;
}

/**
 * Product-level winter advisory thresholds (not official meteorological or medical standards).
 */
export const DEFAULT_WINTER_THRESHOLDS: WinterArrivalThresholds = {
  lowApparentTempC: 10,
  veryLowApparentTempC: 5,
  poorVisibilityMeters: 1000,
  rainPrecipitationMm: 0.5,
  rainProbabilityPercent: 60,
  strongWindKmh: 30,
  adverseWeatherBufferMinutes: 5,
};

export interface ArrivalWeatherSummary {
  condition: string;
  temperatureC: number | null;
  apparentTemperatureC: number | null;
  windSpeedKmh: number | null;
  visibilityMeters: number | null;
  precipitationMm: number | null;
  precipitationProbability: number | null;
  observedAt: string;
  fetchedAt: string;
}

export interface ArrivalRecommendationResult {
  queueEta: EtaCalculationResult;
  suggestedArrivalWindow: EtaArrivalRange | null;
  weatherAvailable: boolean;
  weather: ArrivalWeatherSummary | null;
  hasIndoorWaiting?: boolean;
  advisory: string | null;
  advisoryFlags: string[];
  reason: string;
  isProvisional: boolean;
  lastWeatherUpdatedAt: string | null;
}

function selectRelevantForecastPoint(
  weather: NormalizedWeather,
  estimatedWaitMinutes: number | null,
  now: Date
): HourlyWeatherPoint | null {
  if (!weather.hourlyForecast.length) {
    return null;
  }

  const targetMs =
    estimatedWaitMinutes !== null
      ? now.getTime() + estimatedWaitMinutes * 60_000
      : now.getTime();

  let closest: HourlyWeatherPoint | null = null;
  let smallestDiff = Number.POSITIVE_INFINITY;

  for (const point of weather.hourlyForecast) {
    const pointMs = new Date(point.time).getTime();
    if (Number.isNaN(pointMs)) continue;
    const diff = Math.abs(pointMs - targetMs);
    if (diff < smallestDiff) {
      smallestDiff = diff;
      closest = point;
    }
  }

  return closest;
}

export function computeArrivalRecommendation(params: {
  eta: EtaCalculationResult;
  weather: NormalizedWeather | null;
  hasFacilityCoordinates: boolean;
  hasIndoorWaiting?: boolean;
  now?: Date;
  thresholds?: Partial<WinterArrivalThresholds>;
}): ArrivalRecommendationResult {
  const now = params.now ?? new Date();
  const thresholds: WinterArrivalThresholds = {
    ...DEFAULT_WINTER_THRESHOLDS,
    ...params.thresholds,
  };
  const { eta, weather, hasFacilityCoordinates } = params;

  const weatherSummary: ArrivalWeatherSummary | null = weather
    ? {
        condition: weather.condition,
        temperatureC: weather.temperatureC,
        apparentTemperatureC: weather.apparentTemperatureC,
        windSpeedKmh: weather.windSpeedKmh,
        visibilityMeters: weather.visibilityMeters,
        precipitationMm: weather.precipitationMm,
        precipitationProbability: weather.precipitationProbability,
        observedAt: weather.observedAt,
        fetchedAt: weather.fetchedAt,
      }
    : null;

  if (eta.queueStatus !== 'OPEN' || eta.estimatedWaitMinutes === null) {
    return {
      queueEta: eta,
      suggestedArrivalWindow: null,
      weatherAvailable: Boolean(weatherSummary),
      weather: weatherSummary,
      advisory: weatherSummary
        ? `Current weather: ${weatherSummary.condition}. ${eta.reason}`
        : null,
      advisoryFlags: [],
      reason: eta.reason,
      isProvisional: true,
      lastWeatherUpdatedAt: weather?.fetchedAt ?? null,
    };
  }

  if (!hasFacilityCoordinates || !weather) {
    return {
      queueEta: eta,
      suggestedArrivalWindow: eta.estimatedArrivalRange,
      weatherAvailable: false,
      weather: null,
      advisory: null,
      advisoryFlags: [],
      reason: !hasFacilityCoordinates
        ? 'Facility coordinates are unavailable. Showing standard queue ETA.'
        : 'Weather information is temporarily unavailable. Showing standard queue ETA.',
      isProvisional: eta.isProvisional,
      lastWeatherUpdatedAt: null,
    };
  }

  const forecastPoint = selectRelevantForecastPoint(weather, eta.estimatedWaitMinutes, now);
  const effectiveApparentTemp =
    forecastPoint?.apparentTemperatureC ?? weather.apparentTemperatureC;
  const effectiveVisibility = forecastPoint?.visibilityMeters ?? weather.visibilityMeters;
  const effectivePrecip = forecastPoint?.precipitationMm ?? weather.precipitationMm;
  const effectivePrecipProb =
    forecastPoint?.precipitationProbability ?? weather.precipitationProbability;
  const effectiveWind = forecastPoint?.windSpeedKmh ?? weather.windSpeedKmh;
  const effectiveCategory = forecastPoint?.category ?? weather.category;

  const flags: string[] = [];
  const advisoryParts: string[] = [];

  if (
    effectiveCategory === 'FOG' ||
    (effectiveVisibility !== null && effectiveVisibility <= thresholds.poorVisibilityMeters)
  ) {
    flags.push('LOW_VISIBILITY');
    advisoryParts.push('Fog or reduced visibility may slow travel. Allow a few extra minutes and check local road conditions.');
  }

  if (
    effectiveCategory === 'RAIN' ||
    effectiveCategory === 'STORM' ||
    effectiveCategory === 'SNOW' ||
    (effectivePrecip !== null && effectivePrecip >= thresholds.rainPrecipitationMm) ||
    (effectivePrecipProb !== null && effectivePrecipProb >= thresholds.rainProbabilityPercent)
  ) {
    flags.push('PRECIPITATION');
    advisoryParts.push('Rain or wet weather is expected around your queue window.');
  }

  if (
    effectiveApparentTemp !== null &&
    effectiveApparentTemp <= thresholds.veryLowApparentTempC
  ) {
    flags.push('SEVERE_COLD');
    advisoryParts.push(
      params.hasIndoorWaiting
        ? `Very cold feels-like temperature (${effectiveApparentTemp}°C). This facility provides indoor waiting; dress warmly for travel.`
        : `Very cold feels-like temperature (${effectiveApparentTemp}°C). Avoid arriving too early to minimize outdoor waiting.`
    );
  } else if (
    effectiveApparentTemp !== null &&
    effectiveApparentTemp <= thresholds.lowApparentTempC
  ) {
    flags.push('COLD_WEATHER');
    advisoryParts.push(
      params.hasIndoorWaiting
        ? `Chilly conditions (${effectiveApparentTemp}°C feels-like). Indoor waiting is available at this facility.`
        : `Chilly conditions (${effectiveApparentTemp}°C feels-like). Dress warmly and plan arrival close to your turn.`
    );
  }

  if (effectiveWind !== null && effectiveWind >= thresholds.strongWindKmh) {
    flags.push('STRONG_WIND');
    advisoryParts.push(`Strong winds (${effectiveWind} km/h) may affect travel.`);
  }

  const hasTravelImpact =
    flags.includes('LOW_VISIBILITY') ||
    flags.includes('PRECIPITATION') ||
    flags.includes('STRONG_WIND');

  // Modest buffer only when queue wait is long enough (>= 15 min) so citizens don't wait outside
  let suggestedWindow = eta.estimatedArrivalRange;
  if (
    hasTravelImpact &&
    eta.estimatedWaitRangeMinutes &&
    eta.estimatedWaitRangeMinutes.min >= 15
  ) {
    const buffer = thresholds.adverseWeatherBufferMinutes;
    const minWait = Math.max(5, eta.estimatedWaitRangeMinutes.min - buffer);
    const maxWait = Math.max(minWait + 2, eta.estimatedWaitRangeMinutes.max - buffer);
    suggestedWindow = {
      earliest: formatTimeIST(new Date(now.getTime() + minWait * 60_000)),
      latest: formatTimeIST(new Date(now.getTime() + maxWait * 60_000)),
    };
  }

  const advisory =
    advisoryParts.length > 0
      ? advisoryParts.join(' ')
      : 'Weather conditions appear normal. Plan to arrive near your estimated queue window.';

  return {
    queueEta: eta,
    suggestedArrivalWindow: suggestedWindow,
    weatherAvailable: true,
    weather: weatherSummary,
    ...(params.hasIndoorWaiting !== undefined ? { hasIndoorWaiting: params.hasIndoorWaiting } : {}),
    advisory,
    advisoryFlags: flags,
    reason:
      flags.length > 0
        ? 'Arrival recommendation combines live queue ETA with facility winter weather conditions.'
        : 'Normal weather conditions; suggested arrival aligns with live queue ETA.',
    isProvisional: eta.isProvisional,
    lastWeatherUpdatedAt: weather.fetchedAt,
  };
}
