import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  extractRegistrationError,
  normalizePhoneInput,
} from '../../frontend/src/pages/auth/RegisterPage.js';
import { indianMobileSchema, passwordSchema } from '../../backend/src/validators/common.js';

describe('Registration Validation UX', () => {
  it('accepts valid Indian mobile number formats without weakening backend validation', () => {
    for (const valid of ['+919876543210', '919876543210', '9876543210']) {
      const normalized = normalizePhoneInput(valid);
      expect(indianMobileSchema.safeParse(normalized).success).toBe(true);
    }

    expect(indianMobileSchema.safeParse('+91 98765-43210').success).toBe(false);
    expect(indianMobileSchema.safeParse('1234567890').success).toBe(false);
  });

  it('normalizes phone input by removing spaces and hyphens before submitting', () => {
    expect(normalizePhoneInput(' +91 98765-43210 ')).toBe('+919876543210');
    expect(normalizePhoneInput('98765 43210')).toBe('9876543210');
    expect(normalizePhoneInput('91-9876-543210')).toBe('919876543210');
    expect(indianMobileSchema.safeParse(normalizePhoneInput('+91 98765-43210')).success).toBe(true);
  });

  it('includes clear password requirements and phone format guidance in RegisterPage', () => {
    const registerSource = fs.readFileSync(
      path.resolve(process.cwd(), 'frontend/src/pages/auth/RegisterPage.tsx'),
      'utf8'
    );

    expect(registerSource).toContain(
      'Use +91 followed by 10 digits, without spaces or hyphens (e.g. +919876543210).'
    );
    expect(registerSource).toContain(
      '8–128 characters, including uppercase, lowercase, number, and special character.'
    );
    expect(passwordSchema.safeParse('Weakpass1').success).toBe(false);
    expect(passwordSchema.safeParse('StrongPass!1').success).toBe(true);
  });

  it('displays backend field-level validation details from error.details', () => {
    const axiosLikeError = {
      response: {
        status: 400,
        data: {
          success: false,
          message: 'Request validation failed',
          error: {
            code: 'VALIDATION_ERROR',
            details: [
              { field: 'phone', message: 'Please provide a valid 10-digit Indian mobile number' },
              { field: 'password', message: 'Password must contain at least one special character' },
            ],
          },
        },
      },
    };

    expect(extractRegistrationError(axiosLikeError)).toBe(
      'phone: Please provide a valid 10-digit Indian mobile number; password: Password must contain at least one special character'
    );
    expect(
      extractRegistrationError({
        response: { data: { message: 'An account with this email already exists' } },
      })
    ).toBe('An account with this email already exists');
    expect(extractRegistrationError(new Error('Network Error'))).toBe(
      'Registration failed. Please check your details.'
    );
  });
});
