import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { APIGatewayProxyEventV2, APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import * as dbModule from '../../backend/src/repositories/db.js';
import { approveOfficer } from '../../backend/src/repositories/adminRepo.js';
import { approveFacility, createFacility } from '../../backend/src/repositories/facilityRepo.js';
import { createService, upsertOperatingHours } from '../../backend/src/repositories/serviceRepo.js';
import {
  callNextToken,
  completeTokenService,
  openTodayQueue,
} from '../../backend/src/repositories/queueRepo.js';
import { bookTokenInQueue, cancelCitizenToken } from '../../backend/src/repositories/tokenRepo.js';
import { calculateQueueEta } from '../../backend/src/algorithms/eta.js';
import { rankAlternativeFacilities } from '../../backend/src/algorithms/alternatives.js';
import { handler as weatherHandler } from '../../backend/src/handlers/weather.js';
import { getBusinessDateIST } from '../../backend/src/utils/date.js';

/**
 * Stateful in-memory PostgreSQL + Cognito harness for end-to-end cross-role workflow testing.
 * Clearly distinct from live RDS/PostgreSQL tests (see postgres.live.test.ts).
 */
function createInMemoryState() {
  const users = new Map<string, any>([
    [
      'admin-1',
      {
        id: 'admin-1',
        cognito_sub: 'sub-admin-1',
        full_name: 'Meera Admin',
        email: 'admin@queuemitra.example',
        phone: '+919000000001',
        role: 'ADMIN',
        is_active: true,
        created_at: new Date(),
        updated_at: new Date(),
      },
    ],
    [
      'officer-1',
      {
        id: 'officer-1',
        cognito_sub: 'sub-officer-1',
        full_name: 'Vikram Officer',
        email: 'officer1@queuemitra.example',
        phone: '+919000000002',
        role: 'OFFICER',
        is_active: false, // Pending admin approval
        created_at: new Date(),
        updated_at: new Date(),
      },
    ],
    [
      'citizen-1',
      {
        id: 'citizen-1',
        cognito_sub: 'sub-citizen-1',
        full_name: 'Rohan Citizen',
        email: 'citizen1@queuemitra.example',
        phone: '+919000000004',
        role: 'CITIZEN',
        is_active: true,
        created_at: new Date(),
        updated_at: new Date(),
      },
    ],
  ]);

  const cognitoGroups = new Map<string, Set<string>>([
    ['admin@queuemitra.example', new Set(['ADMIN'])],
    ['officer1@queuemitra.example', new Set()],
    ['citizen1@queuemitra.example', new Set(['CITIZEN'])],
  ]);

  const facilities = new Map<string, any>();
  const services = new Map<string, any>();
  const operatingHours = new Map<string, any>();
  const queues = new Map<string, any>();
  const tokens = new Map<string, any>();
  const notifications: any[] = [];
  const auditLogs: any[] = [];

  let seq = 1;
  const nextUuid = (prefix: string) => `${prefix}-0000-0000-0000-00000000000${seq++}`;

  const query = async (sql: string, params: readonly unknown[] = []) => {
    const s = sql.trim();

    if (s.startsWith("SELECT id, email, is_active FROM users")) {
      const u = users.get(String(params[0]));
      return { rows: u && u.role === 'OFFICER' ? [u] : [] };
    }
    if (s.startsWith("SELECT * FROM users WHERE id = $1 AND role = 'OFFICER'")) {
      const u = users.get(String(params[0]));
      return { rows: u && u.role === 'OFFICER' ? [u] : [] };
    }
    if (s.startsWith('UPDATE users SET is_active = TRUE')) {
      const u = users.get(String(params[0]));
      u.is_active = true;
      return { rows: [u] };
    }
    if (s.startsWith('INSERT INTO facilities')) {
      const id = nextUuid('fac');
      const row = {
        id,
        name: params[0],
        category: params[1],
        description: params[2],
        address: params[3],
        city: params[4],
        state: params[5],
        postal_code: params[6],
        latitude: params[7],
        longitude: params[8],
        has_indoor_waiting: Boolean(params[9]),
        approval_status: 'PENDING',
        operating_status: 'OPEN',
        created_by: params[10],
        approved_by: null,
        approved_at: null,
        rejection_reason: null,
        rejected_by: null,
        rejected_at: null,
        created_at: new Date(),
        updated_at: new Date(),
      };
      facilities.set(id, row);
      return { rows: [row] };
    }
    if (s.startsWith('SELECT * FROM facilities WHERE id = $1 FOR UPDATE')) {
      const f = facilities.get(String(params[0]));
      return { rows: f ? [f] : [] };
    }
    if (s.includes("SET approval_status = 'APPROVED'")) {
      const f = facilities.get(String(params[0]));
      f.approval_status = 'APPROVED';
      f.approved_by = params[1];
      f.approved_at = new Date();
      return { rows: [f] };
    }
    if (s.includes('FROM facilities f') && s.includes('WHERE f.id = $1')) {
      const f = facilities.get(String(params[0]));
      return {
        rows: f
          ? [{ id: f.id, approval_status: f.approval_status, created_by: f.created_by, is_assigned: false }]
          : [],
      };
    }
    if (s.startsWith('INSERT INTO services')) {
      const id = nextUuid('svc');
      const row = {
        id,
        facility_id: params[0],
        name: params[1],
        description: params[2],
        average_service_minutes: params[3],
        daily_capacity: params[4],
        is_active: true,
        created_at: new Date(),
        updated_at: new Date(),
      };
      services.set(id, row);
      return { rows: [row] };
    }
    if (s.startsWith('INSERT INTO facility_operating_hours')) {
      const key = `${params[0]}:${params[1]}`;
      const row = {
        id: nextUuid('hr'),
        facility_id: params[0],
        day_of_week: params[1],
        opening_time: params[2],
        closing_time: params[3],
        is_closed: params[4],
      };
      operatingHours.set(key, row);
      return { rows: [row] };
    }
    if (s.includes('FROM services s') && s.includes('JOIN facilities f') && s.includes('WHERE s.id = $1')) {
      const svc = services.get(String(params[0]));
      const fac = svc ? facilities.get(svc.facility_id) : null;
      return {
        rows:
          svc && fac
            ? [
                {
                  service_id: svc.id,
                  service_active: svc.is_active,
                  facility_id: fac.id,
                  approval_status: fac.approval_status,
                  created_by: fac.created_by,
                  is_assigned: false,
                },
              ]
            : [],
      };
    }
    if (s.startsWith('SELECT * FROM queues WHERE service_id = $1')) {
      const found = Array.from(queues.values()).find(
        (q) => q.service_id === params[0] && q.queue_date === params[1]
      );
      return { rows: found ? [found] : [] };
    }
    if (s.startsWith('INSERT INTO queues')) {
      const id = nextUuid('que');
      const row = {
        id,
        service_id: params[0],
        queue_date: params[1],
        status: 'OPEN',
        current_token_number: 0,
        next_token_number: 1,
        created_at: new Date(),
        updated_at: new Date(),
      };
      queues.set(id, row);
      return { rows: [row] };
    }
    if (s.includes('FROM queues q') && s.includes('s.daily_capacity') && s.includes('WHERE q.id = $1')) {
      const q = queues.get(String(params[0]));
      const svc = q ? services.get(q.service_id) : null;
      const fac = svc ? facilities.get(svc.facility_id) : null;
      return {
        rows:
          q && svc && fac
            ? [
                {
                  ...q,
                  facility_id: fac.id,
                  service_active: svc.is_active,
                  daily_capacity: svc.daily_capacity,
                  approval_status: fac.approval_status,
                },
              ]
            : [],
      };
    }
    if (s.includes('FROM queues q') && s.includes('WHERE q.id = $1')) {
      const q = queues.get(String(params[0]));
      const svc = q ? services.get(q.service_id) : null;
      const fac = svc ? facilities.get(svc.facility_id) : null;
      return {
        rows:
          q && svc && fac
            ? [{ ...q, approval_status: fac.approval_status, created_by: fac.created_by, is_assigned: false }]
            : [],
      };
    }
    if (s.includes("status IN ('BOOKED', 'ARRIVED', 'SERVING')")) {
      const found = Array.from(tokens.values()).find(
        (t) =>
          t.queue_id === params[0] &&
          t.citizen_user_id === params[1] &&
          ['BOOKED', 'ARRIVED', 'SERVING'].includes(t.status)
      );
      return { rows: found ? [found] : [] };
    }
    if (s.startsWith('UPDATE queues SET next_token_number = next_token_number + 1')) {
      const q = queues.get(String(params[0]));
      q.next_token_number += 1;
      return { rows: [q] };
    }
    if (s.startsWith('UPDATE queues SET current_token_number')) {
      const q = queues.get(String(params[0]));
      q.current_token_number = Number(params[1]);
      return { rows: [q] };
    }
    if (s.startsWith('INSERT INTO tokens')) {
      const id = nextUuid('tok');
      const row = {
        id,
        queue_id: params[0],
        facility_id: params[1],
        service_id: params[2],
        citizen_user_id: params[3],
        token_number: params[4],
        status: 'BOOKED',
        booked_at: new Date(),
        cancelled_at: null,
        arrived_at: null,
        serving_at: null,
        completed_at: null,
      };
      tokens.set(id, row);
      return { rows: [row] };
    }
    if (s.startsWith('UPDATE tokens') && s.includes("status = 'SERVING'")) {
      const t = tokens.get(String(params[0]));
      t.status = 'SERVING';
      t.arrived_at = t.arrived_at ?? new Date();
      t.serving_at = new Date();
      return { rows: [t] };
    }
    if (s.startsWith('UPDATE tokens') && s.includes("status = 'COMPLETED'")) {
      const t = tokens.get(String(params[0]));
      t.status = 'COMPLETED';
      t.completed_at = new Date();
      return { rows: [t] };
    }
    if (s.startsWith('UPDATE tokens') && s.includes("status = 'CANCELLED'")) {
      const t = tokens.get(String(params[0]));
      t.status = 'CANCELLED';
      t.cancelled_at = new Date();
      return { rows: [t] };
    }
    if (s.includes("status = 'SERVING'")) {
      const found = Array.from(tokens.values()).find(
        (t) => t.queue_id === params[0] && t.status === 'SERVING'
      );
      return { rows: found ? [found] : [] };
    }
    if (s.includes("status IN ('ARRIVED', 'BOOKED')") && s.includes('token_number ASC')) {
      const list = Array.from(tokens.values())
        .filter((t) => t.queue_id === params[0] && ['ARRIVED', 'BOOKED'].includes(t.status))
        .sort((a, b) => (a.queue_position ?? a.token_number) - (b.queue_position ?? b.token_number));
      return { rows: list.slice(0, 1) };
    }
    if (s.startsWith('SELECT * FROM tokens WHERE id = $1')) {
      const t = tokens.get(String(params[0]));
      return { rows: t ? [t] : [] };
    }
    if (s.startsWith('SELECT created_by AS officer_id FROM facilities')) {
      const f = facilities.get(String(params[0]));
      return { rows: f ? [{ officer_id: f.created_by }] : [] };
    }
    if (s.startsWith('INSERT INTO notifications')) {
      const row = {
        id: nextUuid('ntf'),
        user_id: params[0],
        title: params[1],
        message: params[2],
        notification_type: params[3],
        channel: 'IN_APP',
        delivery_status: 'SENT',
        read_at: null,
        sent_at: new Date(),
        created_at: new Date(),
      };
      notifications.push(row);
      return { rows: [row] };
    }
    if (s.startsWith('INSERT INTO audit_logs')) {
      const isOfficerApproved = s.includes("'OFFICER_APPROVED'");
      auditLogs.push({
        id: nextUuid('aud'),
        actor_user_id: params[0],
        action: isOfficerApproved ? 'OFFICER_APPROVED' : params[1],
        entity_type: isOfficerApproved ? 'USER' : params[2],
        entity_id: isOfficerApproved ? params[1] : params[3],
        metadata: JSON.parse(String((isOfficerApproved ? params[2] : params[4]) ?? '{}')),
        created_at: new Date(),
      });
      return { rows: [] };
    }

    return { rows: [] };
  };

  const txRunner = async (fn: (client: any) => Promise<any>) => fn({ query });

  const cognitoSvc = {
    addUserToGroup: async (email: string, group: string) => {
      const set = cognitoGroups.get(email) ?? new Set();
      set.add(group);
      cognitoGroups.set(email, set);
    },
    removeUserFromGroup: async (email: string, group: string) => {
      cognitoGroups.get(email)?.delete(group);
    },
  };

  return {
    users,
    cognitoGroups,
    facilities,
    services,
    operatingHours,
    queues,
    tokens,
    notifications,
    auditLogs,
    query,
    txRunner,
    cognitoSvc,
  };
}

describe('Step 15: End-to-End Cross-Role Integration Journey', () => {
  let state: ReturnType<typeof createInMemoryState>;

  beforeEach(() => {
    vi.restoreAllMocks();
    state = createInMemoryState();
    vi.spyOn(dbModule, 'query').mockImplementation(state.query as never);
  });

  it('executes complete Admin -> Officer -> Citizen -> Cross-Role workflow', async () => {
    // 1. ADMIN approves pending officer
    const approvedOfficer = await approveOfficer(
      'officer-1',
      'admin-1',
      state.cognitoSvc,
      state.txRunner as never
    );
    expect(approvedOfficer.isActive).toBe(true);
    expect(state.cognitoGroups.get('officer1@queuemitra.example')?.has('OFFICER')).toBe(true);

    // 2. OFFICER registers facility (starts PENDING), ADMIN approves it
    const pendingFacility = await createFacility({
      name: 'Himalayan Clinic (E2E)',
      category: 'HOSPITAL',
      address: '14 Pinecrest Rd',
      city: 'Shimla',
      state: 'Himachal Pradesh',
      postalCode: '171001',
      latitude: 31.1048,
      longitude: 77.1734,
      createdBy: 'officer-1',
    });
    expect(pendingFacility.approvalStatus).toBe('PENDING');

    const approvedFacility = await approveFacility(
      pendingFacility.id,
      'admin-1',
      state.txRunner as never
    );
    expect(approvedFacility.approvalStatus).toBe('APPROVED');

    // 3. OFFICER configures service, weekly operating hours, and opens today's queue
    const service = await createService(
      approvedFacility.id,
      'officer-1',
      { name: 'General OPD', averageServiceMinutes: 10, dailyCapacity: 50 },
      state.txRunner as never
    );
    expect(service.isActive).toBe(true);

    const hours = await upsertOperatingHours(
      approvedFacility.id,
      'officer-1',
      [
        { dayOfWeek: 'MONDAY', isClosed: false, openingTime: '09:00', closingTime: '17:00' },
        { dayOfWeek: 'TUESDAY', isClosed: false, openingTime: '09:00', closingTime: '17:00' },
        { dayOfWeek: 'WEDNESDAY', isClosed: false, openingTime: '09:00', closingTime: '17:00' },
        { dayOfWeek: 'THURSDAY', isClosed: false, openingTime: '09:00', closingTime: '17:00' },
        { dayOfWeek: 'FRIDAY', isClosed: false, openingTime: '09:00', closingTime: '17:00' },
        { dayOfWeek: 'SATURDAY', isClosed: false, openingTime: '09:00', closingTime: '13:00' },
        { dayOfWeek: 'SUNDAY', isClosed: true, openingTime: null, closingTime: null },
      ],
      state.txRunner as never
    );
    expect(hours).toHaveLength(7);

    const queue = await openTodayQueue(service.id, 'officer-1', state.txRunner as never);
    expect(queue.status).toBe('OPEN');
    expect(queue.queueDate).toBe(getBusinessDateIST());

    // 4. CITIZEN books a token, views ETA & Winter Arrival Recommendation
    const bookedToken = await bookTokenInQueue(
      queue.id,
      'citizen-1',
      service.id,
      state.txRunner as never
    );
    expect(bookedToken.tokenNumber).toBe(1);
    expect(bookedToken.status).toBe('BOOKED');

    const eta = calculateQueueEta({
      queueId: queue.id,
      queueStatus: 'OPEN',
      tokens: [
        {
          id: bookedToken.id,
          tokenNumber: bookedToken.tokenNumber,
          status: bookedToken.status,
          servingAt: null,
          completedAt: null,
        },
      ],
      fallbackServiceMinutes: 10,
      targetToken: {
        id: bookedToken.id,
        tokenNumber: bookedToken.tokenNumber,
        status: bookedToken.status,
      },
    });
    expect(eta.tokensAhead).toBe(0);

    const weatherRes = await weatherHandler(
      {
        rawPath: '/api/public/weather/arrival',
        body: JSON.stringify({
          eta,
          latitude: 31.1048,
          longitude: 77.1734,
        }),
        requestContext: { http: { method: 'POST', path: '/api/public/weather/arrival' } },
      } as unknown as APIGatewayProxyEventV2,
      {
        weatherService: {
          getWeather: vi.fn().mockResolvedValue({
            provider: 'open-meteo',
            latitude: 31.1048,
            longitude: 77.1734,
            timezone: 'Asia/Kolkata',
            observedAt: '2026-12-17T11:00',
            fetchedAt: new Date().toISOString(),
            temperatureC: 7,
            apparentTemperatureC: 4,
            precipitationMm: 0,
            precipitationProbability: 10,
            windSpeedKmh: 10,
            visibilityMeters: 600,
            weatherCode: 45,
            condition: 'Foggy',
            category: 'FOG',
            hourlyForecast: [],
          }),
        },
      }
    );
    expect(weatherRes.statusCode).toBe(200);
    const arrivalBody = JSON.parse(weatherRes.body ?? '{}').data;
    expect(arrivalBody.weatherAvailable).toBe(true);
    expect(arrivalBody.advisoryFlags).toContain('LOW_VISIBILITY');

    // 5. CITIZEN discovers alternative facilities without touching existing token
    const altResult = rankAlternativeFacilities({
      candidates: [
        {
          facilityId: 'alt-fac-1',
          facilityName: 'Pinecrest Health Center',
          category: 'HOSPITAL',
          address: '20 Ridge Rd',
          city: 'Shimla',
          state: 'HP',
          postalCode: '171001',
          latitude: 31.108,
          longitude: 77.176,
          approvalStatus: 'APPROVED',
          operatingStatus: 'OPEN',
          serviceId: 'alt-svc-1',
          serviceName: 'General OPD',
          averageServiceMinutes: 8,
          dailyCapacity: 40,
          serviceActive: true,
          queueId: 'alt-q-1',
          queueStatus: 'OPEN',
          nextTokenNumber: 1,
          tokens: [],
        },
      ],
      excludeFacilityId: approvedFacility.id,
      citizenLatitude: 31.1048,
      citizenLongitude: 77.1734,
    });
    expect(altResult.alternatives).toHaveLength(1);
    expect(state.tokens.get(bookedToken.id)?.status).toBe('BOOKED');

    // 6. CROSS-ROLE: Officer calls citizen token & completes service; citizen receives notifications
    const called = await callNextToken(queue.id, 'officer-1', state.txRunner as never);
    expect(called.calledToken?.status).toBe('SERVING');

    const completed = await completeTokenService(
      queue.id,
      bookedToken.id,
      'officer-1',
      state.txRunner as never
    );
    expect(completed.status).toBe('COMPLETED');

    const citizenNotifTypes = state.notifications
      .filter((n) => n.user_id === 'citizen-1')
      .map((n) => n.notification_type);
    expect(citizenNotifTypes).toEqual([
      'TOKEN_BOOKED',
      'TOKEN_CALLED',
      'SERVICE_COMPLETED',
    ]);

    // 7. ADMIN sees complete audit trail
    const auditActions = state.auditLogs.map((a) => a.action);
    expect(auditActions).toContain('OFFICER_APPROVED');
    expect(auditActions).toContain('FACILITY_APPROVED');
    expect(auditActions).toContain('SERVICE_CREATED');
    expect(auditActions).toContain('QUEUE_OPENED');
    expect(auditActions).toContain('TOKEN_BOOKED');
    expect(auditActions).toContain('TOKEN_CALLED');
    expect(auditActions).toContain('TOKEN_COMPLETED');

    // 8. CITIZEN can cancel a newly booked eligible token
    const token2 = await bookTokenInQueue(queue.id, 'citizen-1', service.id, state.txRunner as never);
    const cancelled = await cancelCitizenToken(token2.id, 'citizen-1', state.txRunner as never);
    expect(cancelled.status).toBe('CANCELLED');
  });
});
