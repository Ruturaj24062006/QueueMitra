import { query } from './db.js';
import {
  rankAlternativeFacilities,
  type AlternativeCandidate,
  type RankedAlternativeFacility,
} from '../algorithms/alternatives.js';
import type { EtaTokenInput } from '../algorithms/eta.js';
import type {
  FacilityCategory,
  FacilityOperatingStatus,
  QueueStatus,
  TokenStatus,
} from '../types.js';
import { getBusinessDateIST } from '../utils/date.js';
import { NotFoundError } from '../utils/errors.js';
import type { PublicFacilitiesQuery } from '../validators/service.js';
import type { OperatingHourRecord, ServiceRecord } from './serviceRepo.js';

export interface PublicFacilitySummary {
  id: string;
  name: string;
  category: FacilityCategory;
  description: string | null;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  latitude: number | null;
  longitude: number | null;
  operatingStatus: FacilityOperatingStatus;
}

export interface PaginatedPublicFacilities {
  facilities: PublicFacilitySummary[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

interface PublicFacilityRow {
  id: string;
  name: string;
  category: FacilityCategory;
  description: string | null;
  address: string;
  city: string;
  state: string;
  postal_code: string;
  latitude: string | number | null;
  longitude: string | number | null;
  operating_status: FacilityOperatingStatus;
}

function mapPublicFacility(row: PublicFacilityRow): PublicFacilitySummary {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    description: row.description,
    address: row.address,
    city: row.city,
    state: row.state,
    postalCode: row.postal_code,
    latitude: row.latitude !== null ? Number(row.latitude) : null,
    longitude: row.longitude !== null ? Number(row.longitude) : null,
    operatingStatus: row.operating_status,
  };
}

export async function listPublicFacilities(
  filters: PublicFacilitiesQuery
): Promise<PaginatedPublicFacilities> {
  const conditions: string[] = [`approval_status = 'APPROVED'`];
  const params: unknown[] = [];

  if (filters.search) {
    params.push(`%${filters.search}%`);
    const idx = params.length;
    conditions.push(`(name ILIKE $${idx} OR city ILIKE $${idx})`);
  }

  if (filters.city) {
    params.push(`%${filters.city}%`);
    conditions.push(`city ILIKE $${params.length}`);
  }

  if (filters.category) {
    params.push(filters.category);
    conditions.push(`category = $${params.length}`);
  }

  const whereClause = conditions.join(' AND ');
  const countRes = await query<{ total: string }>(
    `SELECT COUNT(*)::text AS total FROM facilities WHERE ${whereClause}`,
    params
  );
  const total = Number(countRes.rows[0]?.total ?? 0);

  const offset = (filters.page - 1) * filters.limit;
  const listParams = [...params, filters.limit, offset];
  const listRes = await query<PublicFacilityRow>(
    `
    SELECT id, name, category, description, address, city, state, postal_code,
           latitude, longitude, operating_status
    FROM facilities
    WHERE ${whereClause}
    ORDER BY name ASC
    LIMIT $${listParams.length - 1} OFFSET $${listParams.length}
    `,
    listParams
  );

  return {
    facilities: listRes.rows.map(mapPublicFacility),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / filters.limit),
    },
  };
}

export async function getPublicFacilityById(
  facilityId: string
): Promise<PublicFacilitySummary> {
  const res = await query<PublicFacilityRow>(
    `
    SELECT id, name, category, description, address, city, state, postal_code,
           latitude, longitude, operating_status
    FROM facilities
    WHERE id = $1 AND approval_status = 'APPROVED'
    LIMIT 1
    `,
    [facilityId]
  );

  if (res.rows.length === 0) {
    throw new NotFoundError('Approved facility not found');
  }

  return mapPublicFacility(res.rows[0]);
}

export async function listPublicFacilityServices(
  facilityId: string
): Promise<ServiceRecord[]> {
  await getPublicFacilityById(facilityId);

  const res = await query<{
    id: string;
    facility_id: string;
    name: string;
    description: string | null;
    average_service_minutes: number;
    daily_capacity: number;
    is_active: boolean;
    created_at: Date | string;
    updated_at: Date | string;
  }>(
    `
    SELECT id, facility_id, name, description, average_service_minutes,
           daily_capacity, is_active, created_at, updated_at
    FROM services
    WHERE facility_id = $1 AND is_active = TRUE
    ORDER BY name ASC
    `,
    [facilityId]
  );

  return res.rows.map((r) => ({
    id: r.id,
    facilityId: r.facility_id,
    name: r.name,
    description: r.description,
    averageServiceMinutes: r.average_service_minutes,
    dailyCapacity: r.daily_capacity,
    isActive: r.is_active,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
  }));
}

export async function getPublicFacilityOperatingHours(
  facilityId: string
): Promise<OperatingHourRecord[]> {
  await getPublicFacilityById(facilityId);

  const res = await query<{
    id: string;
    facility_id: string;
    day_of_week: OperatingHourRecord['dayOfWeek'];
    opening_time: string | null;
    closing_time: string | null;
    is_closed: boolean;
  }>(
    `
    SELECT id, facility_id, day_of_week, opening_time, closing_time, is_closed
    FROM facility_operating_hours
    WHERE facility_id = $1
    ORDER BY CASE day_of_week
      WHEN 'MONDAY' THEN 1
      WHEN 'TUESDAY' THEN 2
      WHEN 'WEDNESDAY' THEN 3
      WHEN 'THURSDAY' THEN 4
      WHEN 'FRIDAY' THEN 5
      WHEN 'SATURDAY' THEN 6
      WHEN 'SUNDAY' THEN 7
    END
    `,
    [facilityId]
  );

  return res.rows.map((r) => ({
    id: r.id,
    facilityId: r.facility_id,
    dayOfWeek: r.day_of_week,
    openingTime: r.opening_time ? r.opening_time.slice(0, 5) : null,
    closingTime: r.closing_time ? r.closing_time.slice(0, 5) : null,
    isClosed: r.is_closed,
  }));
}

export interface PublicQueueAvailability {
  queueId: string | null;
  serviceId: string;
  queueDate: string;
  status: QueueStatus;
  bookingAvailable: boolean;
  waitingTokensCount: number;
  currentTokenNumber: number;
  dailyCapacity: number;
}

export async function getPublicServiceQueueToday(
  serviceId: string
): Promise<PublicQueueAvailability> {
  const svcRes = await query<{ id: string; daily_capacity: number }>(
    `
    SELECT s.id, s.daily_capacity
    FROM services s
    JOIN facilities f ON f.id = s.facility_id
    WHERE s.id = $1 AND s.is_active = TRUE AND f.approval_status = 'APPROVED'
    LIMIT 1
    `,
    [serviceId]
  );

  if (svcRes.rows.length === 0) {
    throw new NotFoundError('Active service at an approved facility not found');
  }

  const dailyCapacity = svcRes.rows[0].daily_capacity;
  const businessDate = getBusinessDateIST();

  const qRes = await query<{
    id: string;
    status: QueueStatus;
    current_token_number: number;
    next_token_number: number;
    waiting_count: string;
  }>(
    `
    SELECT
      q.id,
      q.status,
      q.current_token_number,
      q.next_token_number,
      (
        SELECT COUNT(*)::text
        FROM tokens t
        WHERE t.queue_id = q.id AND t.status IN ('BOOKED', 'ARRIVED')
      ) AS waiting_count
    FROM queues q
    WHERE q.service_id = $1 AND q.queue_date = $2::date
    LIMIT 1
    `,
    [serviceId, businessDate]
  );

  if (qRes.rows.length === 0) {
    return {
      queueId: null,
      serviceId,
      queueDate: businessDate,
      status: 'CLOSED',
      bookingAvailable: false,
      waitingTokensCount: 0,
      currentTokenNumber: 0,
      dailyCapacity,
    };
  }

  const q = qRes.rows[0];
  const bookingAvailable = q.status === 'OPEN' && q.next_token_number <= dailyCapacity;

  return {
    queueId: q.id,
    serviceId,
    queueDate: businessDate,
    status: q.status,
    bookingAvailable,
    waitingTokensCount: Number(q.waiting_count ?? 0),
    currentTokenNumber: q.current_token_number,
    dailyCapacity,
  };
}

export interface AlternativeFacilitiesResult {
  requestedServiceName: string;
  isDistanceBased: boolean;
  alternatives: RankedAlternativeFacility[];
}

export async function findAlternativeFacilities(params: {
  serviceId: string;
  latitude?: number;
  longitude?: number;
  city?: string;
  radiusKm?: number;
  limit?: number;
}): Promise<AlternativeFacilitiesResult> {
  const refRes = await query<{
    id: string;
    name: string;
    facility_id: string;
    category: FacilityCategory;
  }>(
    `
    SELECT s.id, s.name, s.facility_id, f.category
    FROM services s
    JOIN facilities f ON f.id = s.facility_id
    WHERE s.id = $1
    LIMIT 1
    `,
    [params.serviceId]
  );

  if (refRes.rows.length === 0) {
    throw new NotFoundError('Requested service not found');
  }

  const ref = refRes.rows[0];
  const businessDate = getBusinessDateIST();

  const queryParams: unknown[] = [ref.name, businessDate, ref.facility_id];
  let cityFilter = '';
  if (params.city && params.latitude === undefined && params.longitude === undefined) {
    queryParams.push(`%${params.city}%`);
    cityFilter = `AND f.city ILIKE $${queryParams.length}`;
  }

  const candRes = await query<{
    facility_id: string;
    facility_name: string;
    category: FacilityCategory;
    address: string;
    city: string;
    state: string;
    postal_code: string;
    latitude: string | number | null;
    longitude: string | number | null;
    approval_status: string;
    operating_status: FacilityOperatingStatus;
    service_id: string;
    service_name: string;
    average_service_minutes: number;
    daily_capacity: number;
    service_active: boolean;
    queue_id: string | null;
    queue_status: QueueStatus | null;
    next_token_number: number | null;
  }>(
    `
    SELECT
      f.id AS facility_id,
      f.name AS facility_name,
      f.category,
      f.address,
      f.city,
      f.state,
      f.postal_code,
      f.latitude,
      f.longitude,
      f.approval_status,
      f.operating_status,
      s.id AS service_id,
      s.name AS service_name,
      s.average_service_minutes,
      s.daily_capacity,
      s.is_active AS service_active,
      q.id AS queue_id,
      q.status AS queue_status,
      q.next_token_number
    FROM services s
    JOIN facilities f ON f.id = s.facility_id
    LEFT JOIN queues q ON q.service_id = s.id AND q.queue_date = $2::date
    WHERE LOWER(s.name) = LOWER($1)
      AND f.id <> $3
      AND f.approval_status = 'APPROVED'
      AND s.is_active = TRUE
      ${cityFilter}
    `,
    queryParams
  );

  const openQueueIds = candRes.rows
    .map((r) => r.queue_id)
    .filter((id): id is string => Boolean(id));

  const tokensByQueue = new Map<string, EtaTokenInput[]>();
  if (openQueueIds.length > 0) {
    const tokRes = await query<{
      id: string;
      queue_id: string;
      token_number: number;
      status: TokenStatus;
      serving_at: Date | string | null;
      completed_at: Date | string | null;
    }>(
      `
      SELECT id, queue_id, token_number, status, serving_at, completed_at
      FROM tokens
      WHERE queue_id = ANY($1::uuid[])
      ORDER BY token_number ASC
      `,
      [openQueueIds]
    );

    for (const row of tokRes.rows) {
      const list = tokensByQueue.get(row.queue_id) ?? [];
      list.push({
        id: row.id,
        tokenNumber: row.token_number,
        status: row.status,
        servingAt: row.serving_at instanceof Date ? row.serving_at.toISOString() : row.serving_at,
        completedAt:
          row.completed_at instanceof Date ? row.completed_at.toISOString() : row.completed_at,
      });
      tokensByQueue.set(row.queue_id, list);
    }
  }

  const candidates: AlternativeCandidate[] = candRes.rows.map((r) => ({
    facilityId: r.facility_id,
    facilityName: r.facility_name,
    category: r.category,
    address: r.address,
    city: r.city,
    state: r.state,
    postalCode: r.postal_code,
    latitude: r.latitude !== null ? Number(r.latitude) : null,
    longitude: r.longitude !== null ? Number(r.longitude) : null,
    approvalStatus: r.approval_status,
    operatingStatus: r.operating_status,
    serviceId: r.service_id,
    serviceName: r.service_name,
    averageServiceMinutes: r.average_service_minutes,
    dailyCapacity: r.daily_capacity,
    serviceActive: r.service_active,
    queueId: r.queue_id,
    queueStatus: r.queue_status,
    nextTokenNumber: r.next_token_number ?? 1,
    tokens: r.queue_id ? tokensByQueue.get(r.queue_id) ?? [] : [],
  }));

  const ranked = rankAlternativeFacilities({
    candidates,
    excludeFacilityId: ref.facility_id,
    citizenLatitude: params.latitude,
    citizenLongitude: params.longitude,
    radiusKm: params.radiusKm,
    limit: params.limit,
  });

  return {
    requestedServiceName: ref.name,
    ...ranked,
  };
}
