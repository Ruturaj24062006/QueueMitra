import { describe, expect, it, vi } from 'vitest';
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyEventV2WithJWTAuthorizer,
} from 'aws-lambda';
import { computeArrivalRecommendation } from '../../backend/src/algorithms/arrival.js';
import {
  createAdminCategoryHandler,
  deactivateAdminCategoryHandler,
  updateAdminCategoryHandler,
} from '../../backend/src/handlers/admin.js';
import { listPublicCategoriesHandler } from '../../backend/src/handlers/public.js';
import { forgotPasswordHandler, resetPasswordHandler } from '../../backend/src/handlers/account.js';
import {
  AmazonLocationTravelProvider,
  calculateWinterTravelAdjustment,
} from '../../backend/src/location/travelTimeService.js';

const VALID_ADMIN_ID = '11111111-1111-4111-8111-111111111111';

function makeEvent(
  method: string,
  path: string,
  body?: unknown,
  pathParameters?: Record<string, string>
): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    version: '2.0',
    routeKey: `${method} ${path}`,
    rawPath: path,
    rawQueryString: '',
    headers: { authorization: 'Bearer test-token' },
    pathParameters,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    isBase64Encoded: false,
    requestContext: {
      accountId: '123456789012',
      apiId: 'api-id',
      domainName: 'localhost',
      domainPrefix: 'localhost',
      http: {
        method,
        path,
        protocol: 'HTTP/1.1',
        sourceIp: '127.0.0.1',
        userAgent: 'vitest',
      },
      requestId: 'req-1',
      routeKey: `${method} ${path}`,
      stage: '$default',
      time: '',
      timeEpoch: Date.now(),
      authorizer: {
        jwt: {
          claims: { sub: 'admin-sub', 'cognito:groups': ['ADMIN'] },
          scopes: [],
        },
      },
    },
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

const mockAdminAuth = async () => ({
  claims: { sub: 'admin-sub', email: 'admin@test.local', groups: ['ADMIN' as const] },
  dbUser: {
    id: VALID_ADMIN_ID,
    cognitoSub: 'admin-sub',
    fullName: 'Test Admin',
    email: 'admin@test.local',
    phone: '9999999999',
    role: 'ADMIN' as const,
    isActive: true,
    approvalStatus: 'APPROVED' as const,
  },
});

describe('Phases 6-8 Features', () => {
  describe('Phase 6: Winter Travel Intelligence & Indoor Waiting', () => {
    it('applies a 25% fog travel buffer over Haversine fallback', async () => {
      const origin = { latitude: 28.6139, longitude: 77.209 };
      const destination = { latitude: 28.6639, longitude: 77.209 }; // ~5.56 km north

      const clearTravel = await calculateWinterTravelAdjustment({
        origin,
        destination,
        isFoggy: false,
      });
      const foggyTravel = await calculateWinterTravelAdjustment({
        origin,
        destination,
        isFoggy: true,
      });

      expect(clearTravel.fogBufferApplied).toBe(false);
      expect(clearTravel.fogBufferMinutes).toBe(0);
      expect(foggyTravel.fogBufferApplied).toBe(true);
      expect(foggyTravel.fogBufferMinutes).toBeGreaterThan(0);
      expect(foggyTravel.adjustedTravelMinutes).toBe(
        foggyTravel.baseTravelMinutes + foggyTravel.fogBufferMinutes
      );
    });

    it('uses AmazonLocationTravelProvider when available and falls back on error', async () => {
      const okProvider = new AmazonLocationTravelProvider('queuemitra-calc', {
        calculateRoute: vi.fn().mockResolvedValue({
          Summary: { Distance: 8.4, DurationSeconds: 1200 },
        }),
      });
      const res = await okProvider.estimateTravelTime(
        { latitude: 28.6, longitude: 77.2 },
        { latitude: 28.65, longitude: 77.25 }
      );
      expect(res.provider).toBe('amazon-location');
      expect(res.durationMinutes).toBe(20);

      const failProvider = new AmazonLocationTravelProvider('queuemitra-calc', {
        calculateRoute: vi.fn().mockRejectedValue(new Error('Network error')),
      });
      const fallbackRes = await failProvider.estimateTravelTime(
        { latitude: 28.6, longitude: 77.2 },
        { latitude: 28.65, longitude: 77.25 }
      );
      expect(fallbackRes.provider).toBe('haversine-fallback');
    });

    it('tailors cold-weather advisory when hasIndoorWaiting is true', () => {
      const now = new Date('2026-01-15T05:00:00.000Z');
      const rec = computeArrivalRecommendation({
        eta: {
          queueId: 'q-1',
          queueStatus: 'OPEN',
          businessDate: '2026-01-15',
          tokensAhead: 2,
          waitingCount: 2,
          currentlyServingTokenNumber: 1,
          averageServiceMinutes: 10,
          historicalSampleCount: 5,
          estimatedWaitMinutes: 20,
          estimatedWaitRangeMinutes: { min: 16, max: 24 },
          estimatedArrivalRange: { earliest: '10:46 AM', latest: '10:54 AM' },
          isProvisional: false,
          reason: 'Live ETA',
          calculatedAt: now.toISOString(),
        },
        weather: {
          provider: 'open-meteo',
          latitude: 28.61,
          longitude: 77.2,
          timezone: 'Asia/Kolkata',
          observedAt: now.toISOString(),
          fetchedAt: now.toISOString(),
          temperatureC: 5,
          apparentTemperatureC: 3,
          precipitationMm: 0,
          precipitationProbability: 0,
          windSpeedKmh: 8,
          visibilityMeters: 2000,
          weatherCode: 0,
          condition: 'Clear sky',
          category: 'CLEAR',
          hourlyForecast: [],
        },
        hasFacilityCoordinates: true,
        hasIndoorWaiting: true,
        now,
      });

      expect(rec.hasIndoorWaiting).toBe(true);
      expect(rec.advisory).toContain('indoor waiting');
    });
  });

  describe('Phase 7: Admin Dynamic Category Management', () => {
    it('lists public categories and lets Admin create, update, and deactivate categories', async () => {
      const listServiceCategories = vi.fn().mockResolvedValue([
        { id: 'cat-1', code: 'HOSPITAL', displayName: 'Hospital', isActive: true },
      ]);
      const publicRes = await listPublicCategoriesHandler(
        makeEvent('GET', '/api/public/categories') as unknown as APIGatewayProxyEventV2,
        { listServiceCategories }
      );
      expect(publicRes.statusCode).toBe(200);

      const createServiceCategory = vi.fn().mockResolvedValue({
        id: 'cat-2',
        code: 'PASSPORT_OFFICE',
        displayName: 'Passport Seva Kendra',
        isActive: true,
      });
      const createRes = await createAdminCategoryHandler(
        makeEvent('POST', '/api/admin/categories', {
          code: 'PASSPORT_OFFICE',
          displayName: 'Passport Seva Kendra',
        }),
        { requireAdmin: mockAdminAuth, createServiceCategory }
      );
      expect(createRes.statusCode).toBe(200);
      expect(createServiceCategory).toHaveBeenCalledWith(
        { code: 'PASSPORT_OFFICE', displayName: 'Passport Seva Kendra' },
        VALID_ADMIN_ID
      );

      const updateServiceCategory = vi.fn().mockResolvedValue({
        id: 'cat-2',
        code: 'PASSPORT_OFFICE',
        displayName: 'Passport Kendra',
        isActive: true,
      });
      const patchRes = await updateAdminCategoryHandler(
        makeEvent(
          'PATCH',
          '/api/admin/categories/PASSPORT_OFFICE',
          { displayName: 'Passport Kendra' },
          { code: 'PASSPORT_OFFICE' }
        ),
        { requireAdmin: mockAdminAuth, updateServiceCategory }
      );
      expect(patchRes.statusCode).toBe(200);

      const deactivateServiceCategory = vi.fn().mockResolvedValue({
        id: 'cat-2',
        code: 'PASSPORT_OFFICE',
        displayName: 'Passport Kendra',
        isActive: false,
      });
      const deleteRes = await deactivateAdminCategoryHandler(
        makeEvent('DELETE', '/api/admin/categories/PASSPORT_OFFICE', undefined, {
          code: 'PASSPORT_OFFICE',
        }),
        { requireAdmin: mockAdminAuth, deactivateServiceCategory }
      );
      expect(deleteRes.statusCode).toBe(200);
    });
  });

  describe('Phase 8: Cognito Forgot & Reset Password', () => {
    it('handles forgot-password and reset-password requests', async () => {
      const forgotPassword = vi.fn().mockResolvedValue(undefined);
      const confirmForgotPassword = vi.fn().mockResolvedValue(undefined);
      const cognito = {
        signUp: vi.fn(),
        addUserToCitizenGroup: vi.fn(),
        addUserToGroup: vi.fn(),
        removeUserFromGroup: vi.fn(),
        confirmSignUp: vi.fn(),
        login: vi.fn(),
        logout: vi.fn(),
        forgotPassword,
        confirmForgotPassword,
      };

      const forgotRes = await forgotPasswordHandler(
        makeEvent('POST', '/api/account/forgot-password', { email: 'user@example.com' }) as unknown as APIGatewayProxyEventV2,
        { cognito }
      );
      expect(forgotRes.statusCode).toBe(200);
      expect(forgotPassword).toHaveBeenCalledWith('user@example.com');

      const resetRes = await resetPasswordHandler(
        makeEvent('POST', '/api/account/reset-password', {
          email: 'user@example.com',
          code: '123456',
          newPassword: 'NewPassword!123',
        }) as unknown as APIGatewayProxyEventV2,
        { cognito }
      );
      expect(resetRes.statusCode).toBe(200);
      expect(confirmForgotPassword).toHaveBeenCalledWith(
        'user@example.com',
        '123456',
        'NewPassword!123'
      );
    });
  });
});
