import { describe, it, expect } from 'vitest';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import {
  extractAuthenticatedUser,
  requireRole,
  authorizeRequest,
} from '../../backend/src/middleware/auth.js';
import { ForbiddenError, UnauthorizedError } from '../../backend/src/utils/errors.js';

function createMockJwtEvent(
  claims?: Record<string, string | number | boolean | string[] | undefined>
): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    version: '2.0',
    routeKey: 'GET /test',
    rawPath: '/test',
    rawQueryString: '',
    headers: {},
    requestContext: {
      accountId: '123456789012',
      apiId: 'api-id',
      domainName: 'example.com',
      domainPrefix: 'api',
      http: {
        method: 'GET',
        path: '/test',
        protocol: 'HTTP/1.1',
        sourceIp: '127.0.0.1',
        userAgent: 'vitest',
      },
      requestId: 'req-1',
      routeKey: 'GET /test',
      stage: '$default',
      time: '17/Dec/2026:14:00:00 +0000',
      timeEpoch: 1797516000000,
      authorizer: claims
        ? {
            jwt: {
              claims,
              scopes: [],
            },
          }
        : undefined,
    } as APIGatewayProxyEventV2WithJWTAuthorizer['requestContext'],
    isBase64Encoded: false,
  };
}

describe('Authentication & Role Authorization Middleware', () => {
  it('rejects requests without JWT authorizer context', () => {
    const event = createMockJwtEvent(undefined);
    expect(() => extractAuthenticatedUser(event)).toThrow(UnauthorizedError);
  });

  it('extracts user and role from Cognito groups claim', () => {
    const event = createMockJwtEvent({
      sub: 'user-123',
      email: 'officer@example.in',
      'cognito:groups': ['OFFICER'],
    });

    const user = extractAuthenticatedUser(event);
    expect(user).toEqual({
      userId: 'user-123',
      email: 'officer@example.in',
      role: 'OFFICER',
      groups: ['OFFICER'],
    });
  });

  it('rejects users without a valid QueueMitra role', () => {
    const event = createMockJwtEvent({
      sub: 'user-456',
      'cognito:groups': ['UNKNOWN_ROLE'],
    });

    expect(() => extractAuthenticatedUser(event)).toThrow(ForbiddenError);
  });

  it('enforces allowed roles on authorizeRequest', () => {
    const citizenEvent = createMockJwtEvent({
      sub: 'citizen-1',
      'cognito:groups': ['CITIZEN'],
    });

    expect(() => authorizeRequest(citizenEvent, ['ADMIN', 'OFFICER'])).toThrow(
      ForbiddenError
    );

    const user = authorizeRequest(citizenEvent, ['CITIZEN']);
    expect(user.role).toBe('CITIZEN');
  });

  it('throws ForbiddenError when requireRole fails', () => {
    expect(() =>
      requireRole(
        { userId: 'u1', role: 'CITIZEN', groups: ['CITIZEN'] },
        ['ADMIN']
      )
    ).toThrow(ForbiddenError);
  });

  it('parses bracketed, quoted, and comma-separated cognito:groups strings from API Gateway HTTP API v2', () => {
    const cases: Array<{ raw: string; expectedRole: 'ADMIN' | 'OFFICER'; expectedGroups: string[] }> = [
      { raw: '[ADMIN]', expectedRole: 'ADMIN', expectedGroups: ['ADMIN'] },
      { raw: '["ADMIN"]', expectedRole: 'ADMIN', expectedGroups: ['ADMIN'] },
      { raw: 'ADMIN', expectedRole: 'ADMIN', expectedGroups: ['ADMIN'] },
      { raw: 'ADMIN,OFFICER', expectedRole: 'ADMIN', expectedGroups: ['ADMIN', 'OFFICER'] },
      { raw: '["ADMIN","OFFICER"]', expectedRole: 'ADMIN', expectedGroups: ['ADMIN', 'OFFICER'] },
      { raw: '[OFFICER, ADMIN, OFFICER]', expectedRole: 'ADMIN', expectedGroups: ['OFFICER', 'ADMIN'] },
    ];

    for (const testCase of cases) {
      const event = createMockJwtEvent({
        sub: 'admin-sub-1',
        email: 'admin.test@example.invalid',
        'cognito:groups': testCase.raw,
      });

      const user = extractAuthenticatedUser(event);
      expect(user.role).toBe(testCase.expectedRole);
      expect(user.groups).toEqual(testCase.expectedGroups);
    }
  });
});
