import type { ApiError } from '../types.js';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly isOperational: boolean;
  public readonly details?: unknown;

  constructor(
    message: string,
    statusCode = 500,
    code = 'INTERNAL_SERVER_ERROR',
    details?: unknown,
    isOperational = true
  ) {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = isOperational;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Validation failed', details?: unknown) {
    super(message, 400, 'VALIDATION_ERROR', details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required') {
    super(message, 401, 'UNAUTHORIZED');
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'You do not have permission to perform this action') {
    super(message, 403, 'FORBIDDEN');
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Requested resource was not found') {
    super(message, 404, 'NOT_FOUND');
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Resource conflict occurred') {
    super(message, 409, 'CONFLICT');
  }
}

export interface NormalizedErrorResult {
  statusCode: number;
  body: ApiError;
}

export function normalizeError(
  error: unknown,
  isProduction = process.env.NODE_ENV === 'production'
): NormalizedErrorResult {
  const timestamp = new Date().toISOString();

  if (error instanceof AppError) {
    const body: ApiError = {
      success: false,
      message: error.message,
      error: {
        code: error.code,
        ...(error.details !== undefined && !isProduction ? { details: error.details } : {}),
      },
      timestamp,
    };

    if (error instanceof ValidationError && error.details !== undefined && isProduction) {
      body.error.details = error.details;
    }

    return {
      statusCode: error.statusCode,
      body,
    };
  }

  return {
    statusCode: 500,
    body: {
      success: false,
      message: isProduction
        ? 'An unexpected internal error occurred'
        : error instanceof Error
          ? error.message
          : 'An unexpected internal error occurred',
      error: {
        code: 'INTERNAL_SERVER_ERROR',
      },
      timestamp,
    },
  };
}
