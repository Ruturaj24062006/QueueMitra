import { describe, it, expect } from 'vitest';
import {
  emailSchema,
  passwordSchema,
  indianMobileSchema,
  uuidSchema,
  paginationSchema,
  parseWithSchema,
} from '../../backend/src/validators/common.js';
import { accountProfileSchema } from '../../backend/src/validators/account.js';
import { ValidationError } from '../../backend/src/utils/errors.js';

describe('Request Validation Schemas', () => {
  it('validates and normalizes emails', () => {
    expect(parseWithSchema(emailSchema, '  Citizen@Example.IN ')).toBe('citizen@example.in');
    expect(() => parseWithSchema(emailSchema, 'invalid-email')).toThrow(ValidationError);
  });

  it('validates strong passwords', () => {
    expect(parseWithSchema(passwordSchema, 'Winter@2026')).toBe('Winter@2026');
    expect(() => parseWithSchema(passwordSchema, 'weak')).toThrow(ValidationError);
  });

  it('validates Indian mobile numbers', () => {
    expect(parseWithSchema(indianMobileSchema, '9876543210')).toBe('9876543210');
    expect(parseWithSchema(indianMobileSchema, '+919876543210')).toBe('+919876543210');
    expect(() => parseWithSchema(indianMobileSchema, '1234567890')).toThrow(ValidationError);
  });

  it('validates UUIDs and pagination defaults', () => {
    const id = '550e8400-e29b-41d4-a716-446655440000';
    expect(parseWithSchema(uuidSchema, id)).toBe(id);
    expect(parseWithSchema(paginationSchema, {})).toEqual({ page: 1, limit: 20 });
    expect(parseWithSchema(paginationSchema, { page: '2', limit: '50' })).toEqual({
      page: 2,
      limit: 50,
    });
  });

  it('validates account profile schema', () => {
    const parsed = parseWithSchema(accountProfileSchema, {
      fullName: 'Aarav Sharma',
      email: 'aarav@example.in',
      mobileNumber: '9812345678',
    });

    expect(parsed.fullName).toBe('Aarav Sharma');
  });
});
