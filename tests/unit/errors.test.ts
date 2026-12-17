import { describe, it, expect } from 'vitest';
import {
  AppError,
  ValidationError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
  normalizeError,
} from '../../backend/src/utils/errors.js';

describe('Custom Error Classes & Error Normalization', () => {
  it('assigns expected status codes and error codes', () => {
    expect(new ValidationError().statusCode).toBe(400);
    expect(new UnauthorizedError().statusCode).toBe(401);
    expect(new ForbiddenError().statusCode).toBe(403);
    expect(new NotFoundError().statusCode).toBe(404);
    expect(new ConflictError().statusCode).toBe(409);
    expect(new AppError('Custom', 422, 'UNPROCESSABLE').code).toBe('UNPROCESSABLE');
  });

  it('hides internal error messages in production', () => {
    const unexpected = new Error('DynamoDB connection string leaked');
    const normalized = normalizeError(unexpected, true);

    expect(normalized.statusCode).toBe(500);
    expect(normalized.body.success).toBe(false);
    expect(normalized.body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(normalized.body.message).toBe('An unexpected internal error occurred');
  });

  it('preserves operational AppError details', () => {
    const err = new NotFoundError('Facility not found');
    const normalized = normalizeError(err, true);

    expect(normalized.statusCode).toBe(404);
    expect(normalized.body.message).toBe('Facility not found');
    expect(normalized.body.error.code).toBe('NOT_FOUND');
  });
});
