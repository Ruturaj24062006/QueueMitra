import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import type { HealthStatus } from '../types.js';
import { logger } from '../utils/logger.js';
import { fromError, ok } from '../utils/response.js';

export async function handler(
  event: APIGatewayProxyEventV2
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const requestId = event.requestContext?.requestId;
    logger.info('Health check requested', { requestId });

    const data: HealthStatus = {
      service: 'QueueMitra API',
      status: 'healthy',
    };

    return ok(data, 'QueueMitra backend is running');
  } catch (error) {
    logger.error('Health check failed', {
      errorMessage: error instanceof Error ? error.message : 'Unknown error',
    });
    return fromError(error);
  }
}
