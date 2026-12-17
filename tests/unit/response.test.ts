import { describe, it, expect } from 'vitest';
import {
  ok,
  created,
  badRequest,
  unauthorized,
  forbidden,
  notFound,
  internalServerError,
  fromError,
} from '../../backend/src/utils/response.js';
import { ValidationError } from '../../backend/src/utils/errors.js';

describe('API Response Utilities', () => {
  it('creates a 200 success response with consistent structure', () => {
    const res = ok({ id: '123' }, 'Loaded');
    expect(res.statusCode).toBe(200);
    expect(res.headers?.['Content-Type']).toContain('application/json');

    const body = JSON.parse(res.body ?? '{}');
    expect(body.success).toBe(true);
    expect(body.message).toBe('Loaded');
    expect(body.data).toEqual({ id: '123' });
    expect(typeof body.timestamp).toBe('string');
  });

  it('creates a 201 created response', () => {
    const res = created({ tokenId: 'T-1' });
    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body ?? '{}');
    expect(body.success).toBe(true);
    expect(body.data).toEqual({ tokenId: 'T-1' });
  });

  it('creates standardized error responses for 400, 401, 403, 404, and 500', () => {
    const cases = [
      { res: badRequest('Invalid input', [{ field: 'email' }]), status: 400, code: 'BAD_REQUEST' },
      { res: unauthorized(), status: 401, code: 'UNAUTHORIZED' },
      { res: forbidden(), status: 403, code: 'FORBIDDEN' },
      { res: notFound(), status: 404, code: 'NOT_FOUND' },
      { res: internalServerError(), status: 500, code: 'INTERNAL_SERVER_ERROR' },
    ];

    for (const item of cases) {
      expect(item.res.statusCode).toBe(item.status);
      const body = JSON.parse(item.res.body ?? '{}');
      expect(body.success).toBe(false);
      expect(body.error.code).toBe(item.code);
      expect(typeof body.timestamp).toBe('string');
    }
  });

  it('maps AppError instances via fromError', () => {
    const res = fromError(new ValidationError('Bad payload', [{ field: 'name' }]), true);
    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body ?? '{}');
    expect(body.success).toBe(false);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details).toEqual([{ field: 'name' }]);
  });
});
