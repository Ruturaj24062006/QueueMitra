import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import * as dbModule from '../../backend/src/repositories/db.js';
import {
  approveOfficer,
  updateOfficerStatus,
} from '../../backend/src/repositories/adminRepo.js';
import { handler as cognitoAdminHandler } from '../../backend/src/handlers/cognitoAdmin.js';
import { ConflictError, ForbiddenError } from '../../backend/src/utils/errors.js';
import {
  clearSyncTicketCachesForTest,
  signCognitoSyncTicket,
  verifyCognitoSyncTicket,
} from '../../backend/src/utils/syncTicket.js';

const OFFICER_ID = '990e8400-e29b-41d4-a716-446655440004';
const ADMIN_ID = '110e8400-e29b-41d4-a716-446655440001';

describe('Step 14.1: Cognito Networking & Cross-System Consistency', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearSyncTicketCachesForTest();
  });

  it('prevents self-approval and logs Cognito failure without activating DB user', async () => {
    await expect(approveOfficer(ADMIN_ID, ADMIN_ID)).rejects.toThrow(ForbiddenError);

    const auditInserts: string[] = [];
    vi.spyOn(dbModule, 'query').mockImplementation(async (sql: string, params?: readonly unknown[]) => {
      if (sql.includes('SELECT id, email, is_active')) {
        return { rows: [{ id: OFFICER_ID, email: 'vikram@example.in', is_active: false }] } as never;
      }
      if (sql.includes('OFFICER_APPROVAL_COGNITO_FAILED')) {
        auditInserts.push(String(params?.[0]));
      }
      return { rows: [] } as never;
    });

    const failingCognito = {
      addUserToGroup: vi.fn().mockRejectedValue(new Error('Cognito network timeout')),
    };

    const txSpy = vi.fn();
    await expect(
      approveOfficer(OFFICER_ID, ADMIN_ID, failingCognito, txSpy as never)
    ).rejects.toThrow('Cognito network timeout');

    // DB transaction was never even entered to set is_active = TRUE
    expect(txSpy).not.toHaveBeenCalled();
    expect(auditInserts).toHaveLength(1);
  });

  it('allows safe retry after Cognito succeeded but DB transaction failed', async () => {
    let dbActive = false;
    vi.spyOn(dbModule, 'query').mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id, email, is_active')) {
        return { rows: [{ id: OFFICER_ID, email: 'vikram@example.in', is_active: dbActive }] } as never;
      }
      return { rows: [] } as never;
    });

    const cognito = {
      addUserToGroup: vi.fn().mockResolvedValue(undefined),
    };

    // First attempt: Cognito succeeds, DB fails
    const failingTx = (async () => {
      throw new Error('DB connection lost');
    }) as never;

    await expect(approveOfficer(OFFICER_ID, ADMIN_ID, cognito, failingTx)).rejects.toThrow(
      'DB connection lost'
    );
    expect(dbActive).toBe(false);

    // Retry attempt: Cognito is idempotent, DB succeeds
    const succeedingTx = (async (fn: (c: never) => Promise<unknown>) =>
      fn({
        query: async (sql: string) => {
          if (sql.includes('SELECT * FROM users')) {
            return {
              rows: [
                {
                  id: OFFICER_ID,
                  cognito_sub: 'sub-off',
                  full_name: 'Vikram',
                  email: 'vikram@example.in',
                  phone: null,
                  role: 'OFFICER',
                  is_active: dbActive,
                  created_at: new Date(),
                  updated_at: new Date(),
                },
              ],
            };
          }
          if (sql.includes('UPDATE users')) {
            dbActive = true;
            return {
              rows: [
                {
                  id: OFFICER_ID,
                  cognito_sub: 'sub-off',
                  full_name: 'Vikram',
                  email: 'vikram@example.in',
                  phone: null,
                  role: 'OFFICER',
                  is_active: true,
                  created_at: new Date(),
                  updated_at: new Date(),
                },
              ],
            };
          }
          return { rows: [] };
        },
      } as never)) as never;

    const approved = await approveOfficer(OFFICER_ID, ADMIN_ID, cognito, succeedingTx);
    expect(approved.isActive).toBe(true);
    expect(cognito.addUserToGroup).toHaveBeenCalledTimes(2);

    // Third attempt: duplicate approval blocked
    await expect(approveOfficer(OFFICER_ID, ADMIN_ID, cognito, succeedingTx)).rejects.toThrow(
      ConflictError
    );
  });

  it('deactivates officer in DB first and records pending audit log if Cognito removal fails', async () => {
    const auditActions: string[] = [];
    vi.spyOn(dbModule, 'query').mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id, email, is_active')) {
        return { rows: [{ id: OFFICER_ID, email: 'vikram@example.in', is_active: true }] } as never;
      }
      if (sql.includes('OFFICER_COGNITO_REMOVAL_PENDING')) {
        auditActions.push('OFFICER_COGNITO_REMOVAL_PENDING');
      }
      return { rows: [] } as never;
    });

    const tx = (async (fn: (c: never) => Promise<unknown>) =>
      fn({
        query: async (sql: string) => {
          if (sql.includes('SELECT id')) {
            return { rows: [{ id: OFFICER_ID }] };
          }
          return { rows: [] };
        },
      } as never)) as never;

    const cognito = {
      addUserToGroup: vi.fn(),
      removeUserFromGroup: vi.fn().mockRejectedValue(new Error('Cognito 503')),
    };

    const res = await updateOfficerStatus(OFFICER_ID, ADMIN_ID, false, cognito, tx);
    expect(res.isActive).toBe(false);
    expect(res.cognitoSynced).toBe(false);
    expect(auditActions).toEqual(['OFFICER_COGNITO_REMOVAL_PENDING']);
  });

  it('enforces ADMIN role and valid HMAC syncTicket on non-VPC CognitoAdminFunction', async () => {
    const validTicket = await signCognitoSyncTicket({
      adminUserId: ADMIN_ID,
      adminSub: 'sub-adm',
      officerId: OFFICER_ID,
      email: 'vikram@example.in',
      action: 'ADD',
    });

    const nonAdminEvent = {
      body: JSON.stringify({ email: 'vikram@example.in', action: 'ADD', syncTicket: validTicket }),
      requestContext: {
        authorizer: {
          jwt: { claims: { sub: 'sub-off', 'cognito:groups': ['OFFICER'] }, scopes: [] },
        },
      },
    } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

    const denied = await cognitoAdminHandler(nonAdminEvent, {
      cognito: { addUserToGroup: vi.fn(), removeUserFromGroup: vi.fn() },
    });
    expect(denied.statusCode).toBe(403);

    // Direct call with ADMIN JWT but mismatched email is rejected
    const wrongEmailEvent = {
      body: JSON.stringify({
        email: 'arbitrary@example.in',
        action: 'ADD',
        syncTicket: validTicket,
      }),
      requestContext: {
        authorizer: {
          jwt: { claims: { sub: 'sub-adm', 'cognito:groups': ['ADMIN'] }, scopes: [] },
        },
      },
    } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

    const wrongEmailRes = await cognitoAdminHandler(wrongEmailEvent, {
      cognito: { addUserToGroup: vi.fn(), removeUserFromGroup: vi.fn() },
    });
    expect(wrongEmailRes.statusCode).toBe(403);

    // Wrong Admin JWT subject is rejected
    const wrongAdminEvent = {
      body: JSON.stringify({ email: 'vikram@example.in', action: 'ADD', syncTicket: validTicket }),
      requestContext: {
        authorizer: {
          jwt: { claims: { sub: 'sub-other-admin', 'cognito:groups': ['ADMIN'] }, scopes: [] },
        },
      },
    } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

    const wrongAdminRes = await cognitoAdminHandler(wrongAdminEvent, {
      cognito: { addUserToGroup: vi.fn(), removeUserFromGroup: vi.fn() },
    });
    expect(wrongAdminRes.statusCode).toBe(403);

    // Valid ticket + matching Admin sub succeeds once
    const adminEvent = {
      body: JSON.stringify({ email: 'vikram@example.in', action: 'ADD', syncTicket: validTicket }),
      requestContext: {
        authorizer: {
          jwt: { claims: { sub: 'sub-adm', 'cognito:groups': ['ADMIN'] }, scopes: [] },
        },
      },
    } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

    const addSpy = vi.fn().mockResolvedValue(undefined);
    const okRes = await cognitoAdminHandler(adminEvent, {
      cognito: { addUserToGroup: addSpy, removeUserFromGroup: vi.fn() },
    });
    expect(okRes.statusCode).toBe(200);
    expect(addSpy).toHaveBeenCalledWith('vikram@example.in', 'OFFICER');

    // Replay of the same ticket on the same container is rejected
    const replayRes = await cognitoAdminHandler(adminEvent, {
      cognito: { addUserToGroup: addSpy, removeUserFromGroup: vi.fn() },
    });
    expect(replayRes.statusCode).toBe(403);
  });

  it('rejects tampered, expired, wrong-officer, wrong-action tickets and missing production secret', async () => {
    const ticket = await signCognitoSyncTicket({
      adminUserId: ADMIN_ID,
      adminSub: 'sub-adm',
      officerId: OFFICER_ID,
      email: 'vikram@example.in',
      action: 'ADD',
    });

    // Tampered signature
    const [payloadB64, sigB64] = ticket.split('.');
    const tamperedSig = `${payloadB64}.${sigB64.slice(0, -2)}AA`;
    await expect(
      verifyCognitoSyncTicket(tamperedSig, {
        adminSub: 'sub-adm',
        email: 'vikram@example.in',
        action: 'ADD',
      })
    ).rejects.toThrow(ForbiddenError);

    // Expired ticket
    const expiredTicket = await signCognitoSyncTicket(
      {
        adminUserId: ADMIN_ID,
        adminSub: 'sub-adm',
        officerId: OFFICER_ID,
        email: 'vikram@example.in',
        action: 'ADD',
      },
      -5
    );
    await expect(
      verifyCognitoSyncTicket(expiredTicket, {
        adminSub: 'sub-adm',
        email: 'vikram@example.in',
        action: 'ADD',
      })
    ).rejects.toThrow(ForbiddenError);

    // Wrong officerId
    await expect(
      verifyCognitoSyncTicket(ticket, {
        adminSub: 'sub-adm',
        email: 'vikram@example.in',
        action: 'ADD',
        officerId: '00000000-0000-4000-8000-000000000099',
      })
    ).rejects.toThrow(ForbiddenError);

    // Wrong action
    await expect(
      verifyCognitoSyncTicket(ticket, {
        adminSub: 'sub-adm',
        email: 'vikram@example.in',
        action: 'REMOVE',
      })
    ).rejects.toThrow(ForbiddenError);

    // Missing secret in production fails closed
    const prevNodeEnv = process.env.NODE_ENV;
    const prevArn = process.env.INTERNAL_SYNC_SECRET_ARN;
    const prevSecret = process.env.INTERNAL_SYNC_SECRET;
    try {
      clearSyncTicketCachesForTest();
      process.env.NODE_ENV = 'production';
      delete process.env.INTERNAL_SYNC_SECRET_ARN;
      delete process.env.INTERNAL_SYNC_SECRET;

      await expect(
        signCognitoSyncTicket({
          adminUserId: ADMIN_ID,
          adminSub: 'sub-adm',
          officerId: OFFICER_ID,
          email: 'vikram@example.in',
          action: 'ADD',
        })
      ).rejects.toThrow(/INTERNAL_SYNC_SECRET_ARN or INTERNAL_SYNC_SECRET is required/i);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevArn !== undefined) process.env.INTERNAL_SYNC_SECRET_ARN = prevArn;
      if (prevSecret !== undefined) process.env.INTERNAL_SYNC_SECRET = prevSecret;
      clearSyncTicketCachesForTest();
    }
  });
});
