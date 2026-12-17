import { describe, it, expect, vi } from 'vitest';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import {
  createFacilityHandler,
  getOfficerFacilityHandler,
  listOfficerFacilitiesHandler,
} from '../../backend/src/handlers/officer.js';
import {
  approveFacilityHandler,
  listAdminFacilitiesHandler,
  rejectFacilityHandler,
} from '../../backend/src/handlers/admin.js';
import {
  approveFacility,
  rejectFacility,
  type FacilityRecord,
  type OfficerFacilityRecord,
} from '../../backend/src/repositories/facilityRepo.js';
import type { AuthorizedUserContext } from '../../backend/src/middleware/auth.js';
import { ConflictError, ForbiddenError } from '../../backend/src/utils/errors.js';

function makeOfficerContext(id = 'officer-1'): AuthorizedUserContext {
  return {
    authUser: { userId: 'sub-off-1', role: 'OFFICER', groups: ['OFFICER'] },
    dbUser: {
      id,
      cognitoSub: 'sub-off-1',
      fullName: 'Vikram Officer',
      email: 'officer@example.in',
      phone: '+919876543210',
      role: 'OFFICER',
      isActive: true,
      createdAt: '2026-12-17T00:00:00.000Z',
      updatedAt: '2026-12-17T00:00:00.000Z',
    },
  };
}

function makeAdminContext(id = 'admin-1'): AuthorizedUserContext {
  return {
    authUser: { userId: 'sub-adm-1', role: 'ADMIN', groups: ['ADMIN'] },
    dbUser: {
      id,
      cognitoSub: 'sub-adm-1',
      fullName: 'Meera Admin',
      email: 'admin@example.in',
      phone: '+919876543211',
      role: 'ADMIN',
      isActive: true,
      createdAt: '2026-12-17T00:00:00.000Z',
      updatedAt: '2026-12-17T00:00:00.000Z',
    },
  };
}

function makeSampleFacility(overrides: Partial<FacilityRecord> = {}): FacilityRecord {
  return {
    id: '550e8400-e29b-41d4-a716-446655440000',
    name: 'Snowline Clinic',
    category: 'HOSPITAL',
    description: 'Winter clinic',
    address: '14 Pinecrest Road',
    city: 'Shimla',
    state: 'Himachal Pradesh',
    postalCode: '171001',
    latitude: 31.1048,
    longitude: 77.1734,
    approvalStatus: 'PENDING',
    operatingStatus: 'CLOSED',
    createdBy: 'officer-1',
    approvedBy: null,
    approvedAt: null,
    rejectionReason: null,
    rejectedBy: null,
    rejectedAt: null,
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
    ...overrides,
  };
}

function makeEvent(
  body?: unknown,
  pathParameters?: Record<string, string>,
  queryStringParameters?: Record<string, string>
): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    body: body !== undefined ? JSON.stringify(body) : undefined,
    pathParameters,
    queryStringParameters,
    requestContext: { http: { method: 'POST', path: '/' } },
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

describe('Step 6: Facility Registration & Admin Approval', () => {
  it('registers a facility as PENDING and prevents approvalStatus spoofing', async () => {
    const createFn = vi.fn().mockResolvedValue(makeSampleFacility());

    const validEvent = makeEvent({
      name: 'Snowline Clinic',
      category: 'HOSPITAL',
      address: '14 Pinecrest Road',
      city: 'Shimla',
      state: 'Himachal Pradesh',
      postalCode: '171001',
    });

    const res = await createFacilityHandler(validEvent, {
      requireOfficer: async () => makeOfficerContext(),
      createFacility: createFn,
    });

    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body ?? '{}');
    expect(body.data.approvalStatus).toBe('PENDING');

    const spoofedEvent = makeEvent({
      name: 'Snowline Clinic',
      category: 'HOSPITAL',
      address: '14 Pinecrest Road',
      city: 'Shimla',
      state: 'Himachal Pradesh',
      postalCode: '171001',
      approvalStatus: 'APPROVED',
    });
    const spoofedRes = await createFacilityHandler(spoofedEvent, {
      requireOfficer: async () => makeOfficerContext(),
      createFacility: createFn,
    });
    expect(spoofedRes.statusCode).toBe(400);
  });

  it('returns 409 on duplicate facility registration', async () => {
    const res = await createFacilityHandler(
      makeEvent({
        name: 'Snowline Clinic',
        category: 'HOSPITAL',
        address: '14 Pinecrest Road',
        city: 'Shimla',
        state: 'Himachal Pradesh',
        postalCode: '171001',
      }),
      {
        requireOfficer: async () => makeOfficerContext(),
        createFacility: vi
          .fn()
          .mockRejectedValue(new ConflictError('A facility with this name already exists')),
      }
    );
    expect(res.statusCode).toBe(409);
  });

  it('blocks non-officers from registering and non-admins from approving', async () => {
    const regRes = await createFacilityHandler(makeEvent({}), {
      requireOfficer: async () => {
        throw new ForbiddenError('Role CITIZEN is not authorized');
      },
    });
    expect(regRes.statusCode).toBe(403);

    const approveRes = await approveFacilityHandler(
      makeEvent(undefined, { id: '550e8400-e29b-41d4-a716-446655440000' }),
      {
        requireAdmin: async () => {
          throw new ForbiddenError('Role OFFICER is not authorized');
        },
      }
    );
    expect(approveRes.statusCode).toBe(403);
  });

  it('prevents an officer from accessing another officer private facility', async () => {
    const res = await getOfficerFacilityHandler(
      makeEvent(undefined, { id: '550e8400-e29b-41d4-a716-446655440000' }),
      {
        requireOfficer: async () => makeOfficerContext('officer-2'),
        getOfficerFacilityById: vi
          .fn()
          .mockRejectedValue(new ForbiddenError('You are not authorized to view this facility')),
      }
    );
    expect(res.statusCode).toBe(403);

    const listRes = await listOfficerFacilitiesHandler(makeEvent(), {
      requireOfficer: async () => makeOfficerContext('officer-1'),
      listOfficerFacilities: vi
        .fn()
        .mockResolvedValue([makeSampleFacility() as OfficerFacilityRecord]),
    });
    expect(listRes.statusCode).toBe(200);
  });

  it('approves and rejects facilities inside transactions with audit logs and prevents self-approval', async () => {
    const auditQueries: string[] = [];
    const mockTxRunner = (rowOverrides: Record<string, unknown>) =>
      (async (fn: (client: never) => Promise<unknown>) => {
        const client = {
          query: async (sql: string) => {
            if (sql.includes('INSERT INTO audit_logs')) {
              auditQueries.push(sql);
            }
            return {
              rows: [
                {
                  id: '550e8400-e29b-41d4-a716-446655440000',
                  name: 'Snowline Clinic',
                  category: 'HOSPITAL',
                  description: null,
                  address: '14 Pinecrest Road',
                  city: 'Shimla',
                  state: 'HP',
                  postal_code: '171001',
                  latitude: null,
                  longitude: null,
                  approval_status: 'PENDING',
                  operating_status: 'CLOSED',
                  created_by: 'officer-1',
                  approved_by: null,
                  approved_at: null,
                  rejection_reason: null,
                  rejected_by: null,
                  rejected_at: null,
                  created_at: new Date(),
                  updated_at: new Date(),
                  ...rowOverrides,
                },
              ],
            };
          },
        };
        return fn(client as never);
      }) as never;

    // Self-approval blocked
    await expect(
      approveFacility(
        '550e8400-e29b-41d4-a716-446655440000',
        'officer-1',
        mockTxRunner({ created_by: 'officer-1' })
      )
    ).rejects.toThrow(ForbiddenError);

    // Admin approval succeeds and writes audit log
    const approved = await approveFacility(
      '550e8400-e29b-41d4-a716-446655440000',
      'admin-1',
      mockTxRunner({ approval_status: 'PENDING' })
    );
    expect(approved).toBeDefined();
    expect(auditQueries).toHaveLength(1);

    // Admin rejection requires reason and writes audit log
    const rejected = await rejectFacility(
      '550e8400-e29b-41d4-a716-446655440000',
      'admin-1',
      'Incomplete address proof',
      mockTxRunner({ approval_status: 'PENDING', rejection_reason: 'Incomplete address proof' })
    );
    expect(rejected.rejectionReason).toBe('Incomplete address proof');
    expect(auditQueries).toHaveLength(2);
  });

  it('validates rejection reason on POST /api/admin/facilities/{id}/reject', async () => {
    const badRes = await rejectFacilityHandler(
      makeEvent({ reason: 'no' }, { id: '550e8400-e29b-41d4-a716-446655440000' }),
      { requireAdmin: async () => makeAdminContext() }
    );
    expect(badRes.statusCode).toBe(400);

    const listRes = await listAdminFacilitiesHandler(
      makeEvent(undefined, undefined, { status: 'PENDING' }),
      {
        requireAdmin: async () => makeAdminContext(),
        listFacilitiesForAdmin: vi.fn().mockResolvedValue([makeSampleFacility()]),
      }
    );
    expect(listRes.statusCode).toBe(200);
  });
});
