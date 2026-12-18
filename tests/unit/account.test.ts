import { describe, it, expect, vi } from 'vitest';
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyEventV2WithJWTAuthorizer,
} from 'aws-lambda';
import {
  getMeHandler,
  handler as accountHandler,
  loginHandler,
  logoutHandler,
  registerHandler,
  updateMeHandler,
} from '../../backend/src/handlers/account.js';
import { handler as cognitoAdminHandler } from '../../backend/src/handlers/cognitoAdmin.js';
import type { CognitoService } from '../../backend/src/services/cognitoAuth.js';
import type { UserProfileRecord } from '../../backend/src/repositories/userRepo.js';
import { requireActiveUser } from '../../backend/src/middleware/auth.js';
import { ForbiddenError, UnauthorizedError } from '../../backend/src/utils/errors.js';

function createMockCognito(): CognitoService {
  return {
    signUp: vi.fn().mockResolvedValue({ userSub: 'sub-123', userConfirmed: false }),
    addUserToCitizenGroup: vi.fn().mockResolvedValue(undefined),
    confirmSignUp: vi.fn().mockResolvedValue(undefined),
    login: vi.fn().mockResolvedValue({
      accessToken: 'acc-tok',
      idToken: 'id-tok',
      refreshToken: 'ref-tok',
      expiresIn: 3600,
      tokenType: 'Bearer',
    }),
    logout: vi.fn().mockResolvedValue(undefined),
  };
}

function createSampleProfile(overrides: Partial<UserProfileRecord> = {}): UserProfileRecord {
  return {
    id: 'user-uuid-1',
    cognitoSub: 'sub-123',
    fullName: 'Rohan Joshi',
    email: 'rohan@example.in',
    phone: '+919876543210',
    role: 'CITIZEN',
    isActive: true,
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
    ...overrides,
  };
}

function createJwtEvent(
  claims?: Record<string, string | string[]>,
  body?: unknown
): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    version: '2.0',
    routeKey: 'GET /api/account/me',
    rawPath: '/api/account/me',
    rawQueryString: '',
    headers: {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
    requestContext: {
      requestId: 'req-1',
      http: { method: 'GET', path: '/api/account/me' },
      authorizer: claims ? { jwt: { claims, scopes: [] } } : undefined,
    } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer['requestContext'],
    isBase64Encoded: false,
  };
}

describe('Account Handlers & Active User RBAC', () => {
  it('registers a citizen with CITIZEN role and active status', async () => {
    const cognito = createMockCognito();
    const createProfile = vi.fn().mockResolvedValue(createSampleProfile());
    const audit = vi.fn().mockResolvedValue(undefined);

    const event = {
      body: JSON.stringify({
        fullName: 'Rohan Joshi',
        email: 'rohan@example.in',
        phone: '9876543210',
        password: 'Winter@2026',
        accountType: 'CITIZEN',
      }),
    } as unknown as APIGatewayProxyEventV2;

    const res = await registerHandler(event, {
      cognito,
      createUserProfile: createProfile,
      recordAuthAuditLog: audit,
    });

    expect(res.statusCode).toBe(201);
    expect(cognito.addUserToCitizenGroup).toHaveBeenCalledWith('rohan@example.in');
    const body = JSON.parse(res.body ?? '{}');
    expect(body.data.role).toBe('CITIZEN');
    expect(body.data.isActive).toBe(true);
    expect(body.data.pendingAdminApproval).toBe(false);
  });

  it('registers an officer as pending (isActive=false) without assigning OFFICER group', async () => {
    const cognito = createMockCognito();
    const createProfile = vi
      .fn()
      .mockResolvedValue(createSampleProfile({ role: 'OFFICER', isActive: false }));
    const audit = vi.fn().mockResolvedValue(undefined);

    const event = {
      body: JSON.stringify({
        fullName: 'Vikram Kulkarni',
        email: 'vikram@example.in',
        phone: '9876543210',
        password: 'Winter@2026',
        accountType: 'OFFICER',
      }),
    } as unknown as APIGatewayProxyEventV2;

    const res = await registerHandler(event, {
      cognito,
      createUserProfile: createProfile,
      recordAuthAuditLog: audit,
    });

    expect(res.statusCode).toBe(201);
    expect(cognito.addUserToCitizenGroup).not.toHaveBeenCalled();
    const body = JSON.parse(res.body ?? '{}');
    expect(body.data.role).toBe('OFFICER');
    expect(body.data.isActive).toBe(false);
    expect(body.data.pendingAdminApproval).toBe(true);
  });

  it('prevents ADMIN self-registration via validation', async () => {
    const cognito = createMockCognito();
    const event = {
      body: JSON.stringify({
        fullName: 'Attacker',
        email: 'attacker@example.in',
        phone: '9876543210',
        password: 'Winter@2026',
        accountType: 'ADMIN',
      }),
    } as unknown as APIGatewayProxyEventV2;

    const res = await registerHandler(event, { cognito });
    expect(res.statusCode).toBe(400);
    expect(cognito.signUp).not.toHaveBeenCalled();
  });

  it('logs in via Cognito and returns tokens', async () => {
    const cognito = createMockCognito();
    const event = {
      body: JSON.stringify({ email: 'rohan@example.in', password: 'Winter@2026' }),
      requestContext: { requestId: 'req-login' },
    } as unknown as APIGatewayProxyEventV2;

    const res = await loginHandler(event, { cognito });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body ?? '{}');
    expect(body.data.idToken).toBe('id-tok');
    expect(body.data.accessToken).toBe('acc-tok');
  });

  it('requires Bearer token for logout and revokes Cognito session', async () => {
    const cognito = createMockCognito();

    const noAuthRes = await logoutHandler({ headers: {} } as unknown as APIGatewayProxyEventV2, {
      cognito,
    });
    expect(noAuthRes.statusCode).toBe(401);

    const okRes = await logoutHandler(
      { headers: { authorization: 'Bearer acc-tok' } } as unknown as APIGatewayProxyEventV2,
      { cognito }
    );
    expect(okRes.statusCode).toBe(200);
    expect(cognito.logout).toHaveBeenCalledWith('acc-tok');
  });

  it('returns current user profile on GET /api/account/me and rejects disabled users', async () => {
    const activeEvent = createJwtEvent({
      sub: 'sub-123',
      'cognito:groups': ['CITIZEN'],
    });

    const okRes = await getMeHandler(activeEvent, {
      findUserByCognitoSub: vi.fn().mockResolvedValue(createSampleProfile()),
    });
    expect(okRes.statusCode).toBe(200);
    const okBody = JSON.parse(okRes.body ?? '{}');
    expect(okBody.data.role).toBe('CITIZEN');

    const disabledRes = await getMeHandler(activeEvent, {
      findUserByCognitoSub: vi
        .fn()
        .mockResolvedValue(createSampleProfile({ isActive: false })),
    });
    expect(disabledRes.statusCode).toBe(403);
  });

  it('allows updating fullName/phone on PATCH /api/account/me and blocks role escalation', async () => {
    const activeProfile = createSampleProfile();
    const updateFn = vi
      .fn()
      .mockResolvedValue(createSampleProfile({ fullName: 'Rohan K. Joshi' }));

    const okEvent = createJwtEvent(
      { sub: 'sub-123', 'cognito:groups': ['CITIZEN'] },
      { fullName: 'Rohan K. Joshi' }
    );
    const okRes = await updateMeHandler(okEvent, {
      findUserByCognitoSub: vi.fn().mockResolvedValue(activeProfile),
      updateUserProfile: updateFn,
    });
    expect(okRes.statusCode).toBe(200);
    expect(updateFn).toHaveBeenCalledWith('sub-123', {
      fullName: 'Rohan K. Joshi',
      phone: undefined,
    });

    const escalationEvent = createJwtEvent(
      { sub: 'sub-123', 'cognito:groups': ['CITIZEN'] },
      { fullName: 'Rohan', role: 'ADMIN' }
    );
    const escalationRes = await updateMeHandler(escalationEvent, {
      findUserByCognitoSub: vi.fn().mockResolvedValue(activeProfile),
      updateUserProfile: updateFn,
    });
    expect(escalationRes.statusCode).toBe(400);
  });

  it('enforces active DB user and role checks in requireActiveUser', async () => {
    const noJwtEvent = createJwtEvent(undefined);
    await expect(requireActiveUser(noJwtEvent)).rejects.toThrow(UnauthorizedError);

    const citizenEvent = createJwtEvent({
      sub: 'sub-123',
      'cognito:groups': ['CITIZEN'],
    });
    await expect(
      requireActiveUser(citizenEvent, ['ADMIN'], {
        findUser: vi.fn().mockResolvedValue(createSampleProfile({ role: 'CITIZEN' })),
      })
    ).rejects.toThrow(ForbiddenError);

    const adminEvent = createJwtEvent({
      sub: 'sub-admin',
      'cognito:groups': ['ADMIN'],
    });
    const ctx = await requireActiveUser(adminEvent, ['ADMIN'], {
      findUser: vi
        .fn()
        .mockResolvedValue(createSampleProfile({ cognitoSub: 'sub-admin', role: 'ADMIN' })),
    });
    expect(ctx.dbUser.role).toBe('ADMIN');
  });

  it('handles internal CREATE_USER_PROFILE and non-VPC CognitoAdmin public auth routing', async () => {
    const profile = createSampleProfile();
    const createUserProfile = vi.fn().mockResolvedValue(profile);
    const recordAuthAuditLog = vi.fn().mockResolvedValue(undefined);

    const internalRes = await accountHandler(
      {
        internalAction: 'CREATE_USER_PROFILE',
        cognitoSub: 'sub-123',
        fullName: 'Rohan Joshi',
        email: 'rohan@example.com',
        phone: '+919876543210',
        role: 'CITIZEN',
        isActive: true,
      },
      { createUserProfile, recordAuthAuditLog }
    );
    expect(internalRes.statusCode).toBe(201);
    expect(createUserProfile).toHaveBeenCalledTimes(1);

    const cognito = createMockCognito();
    const loginEvent = {
      version: '2.0',
      routeKey: 'POST /api/account/login',
      rawPath: '/api/account/login',
      rawQueryString: '',
      headers: {},
      body: JSON.stringify({ email: 'rohan@example.com', password: 'Password!123' }),
      isBase64Encoded: false,
      requestContext: { http: { method: 'POST', path: '/api/account/login' } },
    } as unknown as APIGatewayProxyEventV2;

    const loginRes = await cognitoAdminHandler(loginEvent, { cognito });
    expect(loginRes.statusCode).toBe(200);
    expect(cognito.login).toHaveBeenCalledWith('rohan@example.com', 'Password!123');
  });
});
