import { describe, it, expect, vi } from 'vitest';
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyEventV2WithJWTAuthorizer,
} from 'aws-lambda';
import {
  createServiceHandler,
  deactivateServiceHandler,
  putOperatingHoursHandler,
  updateServiceHandler,
} from '../../backend/src/handlers/officer.js';
import { listPublicFacilitiesHandler } from '../../backend/src/handlers/public.js';
import {
  createService,
  type ServiceRecord,
} from '../../backend/src/repositories/serviceRepo.js';
import type { AuthorizedUserContext } from '../../backend/src/middleware/auth.js';
import { ConflictError, ForbiddenError } from '../../backend/src/utils/errors.js';

const FACILITY_ID = '550e8400-e29b-41d4-a716-446655440000';
const SERVICE_ID = '660e8400-e29b-41d4-a716-446655440001';

function officerCtx(id = 'officer-1'): AuthorizedUserContext {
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

function sampleService(overrides: Partial<ServiceRecord> = {}): ServiceRecord {
  return {
    id: SERVICE_ID,
    facilityId: FACILITY_ID,
    name: 'General OPD',
    description: 'Outpatient consultation',
    averageServiceMinutes: 12,
    dailyCapacity: 80,
    isActive: true,
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
    ...overrides,
  };
}

function makeOfficerEvent(
  body?: unknown,
  pathParameters?: Record<string, string>
): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    body: body !== undefined ? JSON.stringify(body) : undefined,
    pathParameters,
    requestContext: { http: { method: 'POST', path: '/' } },
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

describe('Step 7: Services, Operating Hours & Public Discovery', () => {
  it('validates positive duration and daily capacity on service creation', async () => {
    const createFn = vi.fn().mockResolvedValue(sampleService());

    const okRes = await createServiceHandler(
      makeOfficerEvent(
        { name: 'General OPD', averageServiceMinutes: 12, dailyCapacity: 80 },
        { facilityId: FACILITY_ID }
      ),
      { requireOfficer: async () => officerCtx(), createService: createFn }
    );
    expect(okRes.statusCode).toBe(201);

    const badDuration = await createServiceHandler(
      makeOfficerEvent(
        { name: 'General OPD', averageServiceMinutes: 0, dailyCapacity: 80 },
        { facilityId: FACILITY_ID }
      ),
      { requireOfficer: async () => officerCtx(), createService: createFn }
    );
    expect(badDuration.statusCode).toBe(400);

    const badCap = await createServiceHandler(
      makeOfficerEvent(
        { name: 'General OPD', averageServiceMinutes: 10, dailyCapacity: -5 },
        { facilityId: FACILITY_ID }
      ),
      { requireOfficer: async () => officerCtx(), createService: createFn }
    );
    expect(badCap.statusCode).toBe(400);
  });

  it('prevents duplicate service names and blocks unauthorized/unapproved facilities', async () => {
    const dupRes = await createServiceHandler(
      makeOfficerEvent(
        { name: 'General OPD', averageServiceMinutes: 10, dailyCapacity: 50 },
        { facilityId: FACILITY_ID }
      ),
      {
        requireOfficer: async () => officerCtx(),
        createService: vi
          .fn()
          .mockRejectedValue(new ConflictError('Duplicate service name')),
      }
    );
    expect(dupRes.statusCode).toBe(409);

    // Unapproved facility check inside repository transaction
    const unapprovedTx = (async (fn: (client: never) => Promise<unknown>) =>
      fn({
        query: async () => ({
          rows: [
            {
              id: FACILITY_ID,
              approval_status: 'PENDING',
              created_by: 'officer-1',
              is_assigned: false,
            },
          ],
        }),
      } as never)) as never;

    await expect(
      createService(
        FACILITY_ID,
        'officer-1',
        { name: 'OPD', averageServiceMinutes: 10, dailyCapacity: 20 },
        unapprovedTx
      )
    ).rejects.toThrow(ForbiddenError);

    // Unauthorized officer check
    const unauthTx = (async (fn: (client: never) => Promise<unknown>) =>
      fn({
        query: async () => ({
          rows: [
            {
              id: FACILITY_ID,
              approval_status: 'APPROVED',
              created_by: 'other-officer',
              is_assigned: false,
            },
          ],
        }),
      } as never)) as never;

    await expect(
      createService(
        FACILITY_ID,
        'officer-1',
        { name: 'OPD', averageServiceMinutes: 10, dailyCapacity: 20 },
        unauthTx
      )
    ).rejects.toThrow(ForbiddenError);
  });

  it('updates and soft-deactivates services while rejecting facilityId tampering', async () => {
    const updateFn = vi.fn().mockResolvedValue(sampleService({ dailyCapacity: 100 }));

    const okRes = await updateServiceHandler(
      makeOfficerEvent({ dailyCapacity: 100 }, { serviceId: SERVICE_ID }),
      { requireOfficer: async () => officerCtx(), updateService: updateFn }
    );
    expect(okRes.statusCode).toBe(200);

    const tamperRes = await updateServiceHandler(
      makeOfficerEvent({ facilityId: FACILITY_ID, dailyCapacity: 100 }, { serviceId: SERVICE_ID }),
      { requireOfficer: async () => officerCtx(), updateService: updateFn }
    );
    expect(tamperRes.statusCode).toBe(400);

    const deactivateRes = await deactivateServiceHandler(
      makeOfficerEvent(undefined, { serviceId: SERVICE_ID }),
      {
        requireOfficer: async () => officerCtx(),
        deactivateService: vi.fn().mockResolvedValue(sampleService({ isActive: false })),
      }
    );
    expect(deactivateRes.statusCode).toBe(200);
    expect(JSON.parse(deactivateRes.body ?? '{}').data.isActive).toBe(false);
  });

  it('validates weekly operating hours, closed days, and invalid time ranges', async () => {
    const upsertFn = vi.fn().mockResolvedValue([]);
    const validHours = [
      { dayOfWeek: 'MONDAY', isClosed: false, openingTime: '09:00', closingTime: '17:00' },
      { dayOfWeek: 'TUESDAY', isClosed: false, openingTime: '09:00', closingTime: '17:00' },
      { dayOfWeek: 'WEDNESDAY', isClosed: false, openingTime: '09:00', closingTime: '17:00' },
      { dayOfWeek: 'THURSDAY', isClosed: false, openingTime: '09:00', closingTime: '17:00' },
      { dayOfWeek: 'FRIDAY', isClosed: false, openingTime: '09:00', closingTime: '17:00' },
      { dayOfWeek: 'SATURDAY', isClosed: false, openingTime: '10:00', closingTime: '14:00' },
      { dayOfWeek: 'SUNDAY', isClosed: true, openingTime: null, closingTime: null },
    ];

    const okRes = await putOperatingHoursHandler(
      makeOfficerEvent({ hours: validHours }, { facilityId: FACILITY_ID }),
      { requireOfficer: async () => officerCtx(), upsertOperatingHours: upsertFn }
    );
    expect(okRes.statusCode).toBe(200);

    // Invalid time range (opening >= closing)
    const invalidHours = [...validHours];
    invalidHours[0] = {
      dayOfWeek: 'MONDAY',
      isClosed: false,
      openingTime: '18:00',
      closingTime: '09:00',
    };
    const badRes = await putOperatingHoursHandler(
      makeOfficerEvent({ hours: invalidHours }, { facilityId: FACILITY_ID }),
      { requireOfficer: async () => officerCtx(), upsertOperatingHours: upsertFn }
    );
    expect(badRes.statusCode).toBe(400);
  });

  it('supports public facility discovery filtering and pagination without auth', async () => {
    const listFn = vi.fn().mockResolvedValue({
      facilities: [],
      pagination: { page: 2, limit: 5, total: 10, totalPages: 2 },
    });

    const event = {
      queryStringParameters: {
        search: 'Shimla',
        category: 'HOSPITAL',
        page: '2',
        limit: '5',
      },
    } as unknown as APIGatewayProxyEventV2;

    const res = await listPublicFacilitiesHandler(event, { listPublicFacilities: listFn });
    expect(res.statusCode).toBe(200);
    expect(listFn).toHaveBeenCalledWith({
      search: 'Shimla',
      category: 'HOSPITAL',
      page: 2,
      limit: 5,
    });
  });
});
