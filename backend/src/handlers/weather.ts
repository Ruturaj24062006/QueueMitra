import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { z } from 'zod';
import { AppError } from '../utils/errors.js';
import { defaultWeatherService, type WeatherService } from '../weather/weatherService.js';
import { fromError, ok } from '../utils/response.js';
import { parseWithSchema } from '../validators/common.js';

const weatherQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lon: z.coerce.number().min(-180).max(180),
});

export interface WeatherHandlerDeps {
  weatherService?: Pick<WeatherService, 'getWeather'>;
}

/**
 * Dedicated non-VPC Lambda handler for fetching Open-Meteo weather data over HTTPS.
 */
export async function handler(
  event: APIGatewayProxyEventV2,
  deps: WeatherHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { lat, lon } = parseWithSchema(
      weatherQuerySchema,
      event.queryStringParameters ?? {}
    );

    const svc = deps.weatherService ?? defaultWeatherService;
    const weather = await svc.getWeather(lat, lon);

    if (!weather) {
      throw new AppError('Weather data is temporarily unavailable', 503, 'WEATHER_UNAVAILABLE');
    }

    return ok(weather, 'Weather data fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}
