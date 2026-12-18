import { describe, it, expect } from 'vitest';
import { loadEnv } from '../../backend/src/config/env.js';

describe('Environment Configuration Validation', () => {
  it('loads valid development defaults without real AWS credentials', () => {
    const env = loadEnv({
      NODE_ENV: 'development',
    });

    expect(env.NODE_ENV).toBe('development');
    expect(env.AWS_REGION).toBe('ap-southeast-2');
    expect(env.DATABASE_PORT).toBe(5432);
    expect(env.DATABASE_NAME).toBe('queuemitra');
  });

  it('accepts local PostgreSQL configuration and optional URLs', () => {
    const env = loadEnv({
      NODE_ENV: 'test',
      AWS_REGION: 'ap-southeast-2',
      DATABASE_HOST: 'localhost',
      DATABASE_PORT: '5432',
      DATABASE_NAME: 'queuemitra_test',
      WEATHER_API_BASE_URL: 'https://api.open-meteo.com/v1',
    });

    expect(env.DATABASE_HOST).toBe('localhost');
    expect(env.DATABASE_NAME).toBe('queuemitra_test');
    expect(env.WEATHER_API_BASE_URL).toBe('https://api.open-meteo.com/v1');
  });

  it('throws a clear error when DATABASE_SECRET_ARN is missing in production', () => {
    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        AWS_REGION: 'ap-southeast-2',
      })
    ).toThrow(/DATABASE_SECRET_ARN is required in production/);
  });

  it('throws a clear error for an invalid WEATHER_API_BASE_URL', () => {
    expect(() =>
      loadEnv({
        NODE_ENV: 'development',
        WEATHER_API_BASE_URL: 'not-a-valid-url',
      })
    ).toThrow(/WEATHER_API_BASE_URL/);
  });
});
