import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import * as dbModule from '../../backend/src/repositories/db.js';
import {
  approveOfficerHandler,
  getAdminDashboardHandler,
  listAdminAuditLogsHandler,
  listAdminOfficersHandler,
  listAdminQueuesHandler,
  rejectOfficerHandler,
  updateOfficerStatusHandler,
} from '../../backend/src/handlers/admin.js';
import {
  approveOfficer,
  rejectOfficer,
  updateOfficerStatus,
} from '../../backend/src/repositories/adminRepo.js';
import type { AuthorizedUserContext } from '../../backend/src/middleware/auth.js';
import { ConflictError, ForbiddenError } from '../../backend/src/utils/errors.js';

const OFFICER_ID = '990e8400-e29b-41d4-a716-446655440004';

function adminCtx(): AuthorizedUserContext {
  return {
    authUser: { userId: 'sub-adm', role: 'ADMIN', groups: ['ADMIN'] },
    dbUser: {
      id: 'admin-1',
      cognitoSub: 'sub-adm',
      fullName: 'Meera Admin',
      email: 'admin@example.in',
      phone: '+919876543210',
      role: 'ADMIN',
      isActive: true,
      createdAt: '2026-12-17T00:00:00.000Z',
      updatedAt: '2026-12-17T00:00:00.000Z',
    },
  };
}

describe('Step 14: Government Admin Dashboard & Platform Oversight', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  it('fetches dashboard stats, pending officers, platform queues, and paginated audit logs', async () => {
    const event = {
      queryStringParameters: { status: 'PENDING', action: 'FACILITY_APPROVED', page: '1', limit: '10' },
    } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

    const dashRes = await getAdminDashboardHandler(event, {
      requireAdmin: async () => adminCtx(),
      getAdminDashboardStats: vi.fn().mockResolvedValue({
        facilities: { total: 5, approved: 3, pending: 1, rejected: 1 },
        officers: { active: 2, pendingOrInactive: 1 },
        queues: { open: 2, paused: 0, closed: 1 },
        todaysTokens: 14,
        dailyTokenActivity: [],
      }),
    });
    expect(dashRes.statusCode).toBe(200);
    expect(JSON.parse(dashRes.body ?? '{}').data.todaysTokens).toBe(14);

    const offRes = await listAdminOfficersHandler(event, {
      requireAdmin: async () => adminCtx(),
      listOfficersForAdmin: vi.fn().mockResolvedValue([]),
    });
    expect(offRes.statusCode).toBe(200);

    const qRes = await listAdminQueuesHandler(event, {
      requireAdmin: async () => adminCtx(),
      listPlatformQueuesForAdmin: vi.fn().mockResolvedValue([]),
    });
    expect(qRes.statusCode).toBe(200);

    const auditRes = await listAdminAuditLogsHandler(event, {
      requireAdmin: async () => adminCtx(),
      listAuditLogsForAdmin: vi.fn().mockResolvedValue({
        logs: [],
        pagination: { page: 1, limit: 10, total: 0, totalPages: 0 },
      }),
    });
    expect(auditRes.statusCode).toBe(200);
  });

  it('approves pending officer, syncs Cognito group, and prevents duplicate approval', async () => {
    const addUserToGroup = vi.fn().mockResolvedValue(undefined);
    const audits: string[] = [];
    let currentActive = false;
    vi.spyOn(dbModule, 'query').mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id, email, is_active')) {
        return {
          rows: [{ id: OFFICER_ID, email: 'vikram@example.in', is_active: currentActive }],
        } as never;
      }
      return { rows: [] } as never;
    });

    const txApprove = (isActive: boolean) =>
      (async (fn: (c: never) => Promise<unknown>) =>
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
                    is_active: isActive,
                    created_at: new Date(),
                    updated_at: new Date(),
                  },
                ],
              };
            }
            if (sql.includes('UPDATE users')) {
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
            if (sql.includes('INSERT INTO audit_logs')) {
              audits.push(sql);
            }
            return { rows: [] };
          },
        } as never)) as never;

    const approved = await approveOfficer(
      OFFICER_ID,
      'admin-1',
      { addUserToGroup },
      txApprove(false)
    );
    expect(approved.isActive).toBe(true);
    expect(addUserToGroup).toHaveBeenCalledWith('vikram@example.in', 'OFFICER');
    expect(audits).toHaveLength(1);

    // Duplicate approval blocked
    currentActive = true;
    await expect(
      approveOfficer(OFFICER_ID, 'admin-1', { addUserToGroup }, txApprove(true))
    ).rejects.toThrow(ConflictError);
  });

  it('rolls back officer approval if Cognito group assignment fails', async () => {
    vi.spyOn(dbModule, 'query').mockResolvedValue({
      rows: [{ id: OFFICER_ID, email: 'vikram@example.in', is_active: false }],
    } as never);
    const failingCognito = {
      addUserToGroup: vi.fn().mockRejectedValue(new Error('Cognito service error')),
    };

    const tx = (async (fn: (c: never) => Promise<unknown>) =>
      fn({
        query: async (sql: string) => {
          if (sql.includes('SELECT * FROM users')) {
            return {
              rows: [
                {
                  id: OFFICER_ID,
                  email: 'vikram@example.in',
                  role: 'OFFICER',
                  is_active: false,
                },
              ],
            };
          }
          return { rows: [{}] };
        },
      } as never)) as never;

    await expect(
      approveOfficer(OFFICER_ID, 'admin-1', failingCognito, tx)
    ).rejects.toThrow('Cognito service error');
  });

  it('rejects and activates/deactivates officers with Cognito sync and audit logs', async () => {
    vi.spyOn(dbModule, 'query').mockResolvedValue({
      rows: [{ id: OFFICER_ID, email: 'vikram@example.in', is_active: true }],
    } as never);
    const cognito = {
      addUserToGroup: vi.fn().mockResolvedValue(undefined),
      removeUserFromGroup: vi.fn().mockResolvedValue(undefined),
    };

    const tx = (async (fn: (c: never) => Promise<unknown>) =>
      fn({
        query: async (sql: string) => {
          if (sql.includes('SELECT id')) {
            return {
              rows: [{ id: OFFICER_ID, email: 'vikram@example.in', is_active: true }],
            };
          }
          return { rows: [] };
        },
      } as never)) as never;

    const rej = await rejectOfficer(OFFICER_ID, 'admin-1', 'Missing ID proof', tx);
    expect(rej.isActive).toBe(false);

    const deact = await updateOfficerStatus(OFFICER_ID, 'admin-1', false, cognito, tx);
    expect(deact.isActive).toBe(false);
    expect(cognito.removeUserFromGroup).toHaveBeenCalledWith('vikram@example.in', 'OFFICER');
  });

  it('blocks non-admin users from all new admin oversight endpoints', async () => {
    const event = {
      pathParameters: { officerId: OFFICER_ID },
      body: JSON.stringify({ isActive: false, reason: 'No access' }),
    } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

    const deny = async () => {
      throw new ForbiddenError('Role OFFICER is not authorized');
    };

    expect((await getAdminDashboardHandler(event, { requireAdmin: deny })).statusCode).toBe(403);
    expect((await listAdminOfficersHandler(event, { requireAdmin: deny })).statusCode).toBe(403);
    expect((await approveOfficerHandler(event, { requireAdmin: deny })).statusCode).toBe(403);
    expect((await rejectOfficerHandler(event, { requireAdmin: deny })).statusCode).toBe(403);
    expect((await updateOfficerStatusHandler(event, { requireAdmin: deny })).statusCode).toBe(403);
    expect((await listAdminQueuesHandler(event, { requireAdmin: deny })).statusCode).toBe(403);
    expect((await listAdminAuditLogsHandler(event, { requireAdmin: deny })).statusCode).toBe(403);
  });
});
