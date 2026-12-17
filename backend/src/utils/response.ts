import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import type { ApiError, ApiResponse } from '../types.js';
import { normalizeError } from './errors.js';

const DEFAULT_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};

function buildResult(
  statusCode: number,
  payload: ApiResponse<unknown> | ApiError
): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode,
    headers: DEFAULT_HEADERS,
    body: JSON.stringify(payload),
  };
}

export function successResponse<T>(
  data: T,
  message = 'Request completed successfully',
  statusCode = 200
): APIGatewayProxyStructuredResultV2 {
  const payload: ApiResponse<T> = {
    success: true,
    message,
    data,
    timestamp: new Date().toISOString(),
  };

  return buildResult(statusCode, payload);
}

export function ok<T>(
  data: T,
  message = 'Request completed successfully'
): APIGatewayProxyStructuredResultV2 {
  return successResponse(data, message, 200);
}

export function created<T>(
  data: T,
  message = 'Resource created successfully'
): APIGatewayProxyStructuredResultV2 {
  return successResponse(data, message, 201);
}

export function errorResponse(
  statusCode: number,
  code: string,
  message: string,
  details?: unknown
): APIGatewayProxyStructuredResultV2 {
  const payload: ApiError = {
    success: false,
    message,
    error: {
      code,
      ...(details !== undefined ? { details } : {}),
    },
    timestamp: new Date().toISOString(),
  };

  return buildResult(statusCode, payload);
}

export function badRequest(
  message = 'Bad request',
  details?: unknown,
  code = 'BAD_REQUEST'
): APIGatewayProxyStructuredResultV2 {
  return errorResponse(400, code, message, details);
}

export function unauthorized(
  message = 'Authentication required',
  code = 'UNAUTHORIZED'
): APIGatewayProxyStructuredResultV2 {
  return errorResponse(401, code, message);
}

export function forbidden(
  message = 'Access denied',
  code = 'FORBIDDEN'
): APIGatewayProxyStructuredResultV2 {
  return errorResponse(403, code, message);
}

export function notFound(
  message = 'Resource not found',
  code = 'NOT_FOUND'
): APIGatewayProxyStructuredResultV2 {
  return errorResponse(404, code, message);
}

export function internalServerError(
  message = 'Internal server error',
  code = 'INTERNAL_SERVER_ERROR'
): APIGatewayProxyStructuredResultV2 {
  return errorResponse(500, code, message);
}

export function fromError(
  error: unknown,
  isProduction = process.env.NODE_ENV === 'production'
): APIGatewayProxyStructuredResultV2 {
  const normalized = normalizeError(error, isProduction);
  return buildResult(normalized.statusCode, normalized.body);
}
