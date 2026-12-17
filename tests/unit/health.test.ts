import { describe, it, expect } from 'vitest';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { handler } from '../../backend/src/handlers/health.js';

describe('Health Check Handler', () => {
  it('returns 200 healthy response without authentication or database access', async () => {
    const mockEvent = {
      version: '2.0',
      routeKey: 'GET /health',
      rawPath: '/health',
      rawQueryString: '',
      headers: {},
      requestContext: {
        requestId: 'health-req-1',
      },
      isBase64Encoded: false,
    } as unknown as APIGatewayProxyEventV2;

    const result = await handler(mockEvent);
    expect(result.statusCode).toBe(200);

    const body = JSON.parse(result.body ?? '{}');
    expect(body.success).toBe(true);
    expect(body.message).toBe('QueueMitra backend is running');
    expect(body.data).toEqual({
      service: 'QueueMitra API',
      status: 'healthy',
    });
    expect(typeof body.timestamp).toBe('string');
  });
});
