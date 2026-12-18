import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { z } from 'zod';
import { computeArrivalRecommendation } from '../algorithms/arrival.js';
import type { EtaCalculationResult } from '../algorithms/eta.js';
import {
  calculateWinterTravelAdjustment,
  type TravelTimeProvider,
} from '../location/travelTimeService.js';
import { isFogCondition } from '../services/graceTimer.js';
import { AppError, ValidationError } from '../utils/errors.js';
import { fromError, ok } from '../utils/response.js';
import { parseWithSchema } from '../validators/common.js';
import {
  defaultWeatherService,
  isValidCoordinates,
  type WeatherService,
} from '../weather/weatherService.js';

const weatherQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lon: z.coerce.number().min(-180).max(180),
});

const etaPayloadSchema = z.object({
  tokenId: z.string().optional(),
  queueId: z.string().min(1),
  queueStatus: z.enum(['OPEN', 'PAUSED', 'CLOSED']),
  businessDate: z.string().min(1),
  tokensAhead: z.number().int().min(0),
  waitingCount: z.number().int().min(0),
  currentlyServingTokenNumber: z.number().int().nullable(),
  averageServiceMinutes: z.number().min(0),
  historicalSampleCount: z.number().int().min(0),
  estimatedWaitMinutes: z.number().min(0).nullable(),
  estimatedWaitRangeMinutes: z
    .object({ min: z.number().min(0), max: z.number().min(0) })
    .nullable(),
  estimatedArrivalRange: z
    .object({ earliest: z.string(), latest: z.string() })
    .nullable(),
  isProvisional: z.boolean(),
  reason: z.string(),
  calculatedAt: z.string(),
});

const arrivalEvaluateSchema = z
  .object({
    eta: etaPayloadSchema,
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    hasIndoorWaiting: z.boolean().optional(),
    originLatitude: z.number().min(-90).max(90).nullable().optional(),
    originLongitude: z.number().min(-180).max(180).nullable().optional(),
  })
  .strict();

export interface WeatherHandlerDeps {
  weatherService?: Pick<WeatherService, 'getWeather'>;
  travelTimeProvider?: TravelTimeProvider;
}

function parseJsonBody(rawBody: string | undefined): unknown {
  if (!rawBody) {
    throw new ValidationError('Request body is required');
  }
  if (rawBody.length > 16_384) {
    throw new ValidationError('Request payload exceeds maximum allowed size');
  }
  try {
    return JSON.parse(rawBody);
  } catch {
    throw new ValidationError('Request body must be valid JSON');
  }
}

/**
 * Dedicated non-VPC Lambda handler for fetching Open-Meteo weather data over HTTPS
 * and computing winter-aware arrival recommendations using server-fetched weather.
 */
export async function handler(
  event: APIGatewayProxyEventV2,
  deps: WeatherHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const method = event.requestContext?.http?.method?.toUpperCase() ?? 'GET';
    const path = event.rawPath ?? '';
    const svc = deps.weatherService ?? defaultWeatherService;

    if (method === 'POST' && path.endsWith('/arrival')) {
      const {
        eta,
        latitude,
        longitude,
        hasIndoorWaiting,
        originLatitude,
        originLongitude,
      } = parseWithSchema(arrivalEvaluateSchema, parseJsonBody(event.body));

      const hasCoords = isValidCoordinates(latitude, longitude);
      const weather =
        hasCoords && typeof latitude === 'number' && typeof longitude === 'number'
          ? await svc.getWeather(latitude, longitude)
          : null;

      const recommendation = computeArrivalRecommendation({
        eta: eta as EtaCalculationResult,
        weather,
        hasFacilityCoordinates: hasCoords,
        hasIndoorWaiting,
      });

      const hasOrigin = isValidCoordinates(originLatitude, originLongitude);
      const travel =
        hasCoords &&
        hasOrigin &&
        typeof latitude === 'number' &&
        typeof longitude === 'number' &&
        typeof originLatitude === 'number' &&
        typeof originLongitude === 'number'
          ? await calculateWinterTravelAdjustment({
              origin: { latitude: originLatitude, longitude: originLongitude },
              destination: { latitude, longitude },
              isFoggy: isFogCondition({
                weatherCode: weather?.weatherCode ?? null,
                visibilityMeters: weather?.visibilityMeters ?? null,
              }),
              estimatedWaitMinMinutes:
                recommendation.queueEta.estimatedWaitRangeMinutes?.min ?? null,
              provider: deps.travelTimeProvider,
            })
          : null;

      return ok(
        {
          ...recommendation,
          ...(travel ? { travel } : {}),
        },
        'Arrival recommendation evaluated successfully'
      );
    }

    const { lat, lon } = parseWithSchema(
      weatherQuerySchema,
      event.queryStringParameters ?? {}
    );

    const weather = await svc.getWeather(lat, lon);
    if (!weather) {
      throw new AppError('Weather data is temporarily unavailable', 503, 'WEATHER_UNAVAILABLE');
    }

    return ok(weather, 'Weather data fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}
