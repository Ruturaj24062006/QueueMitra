import { query } from './db.js';
import type { FacilityCategory, FacilityOperatingStatus, QueueStatus } from '../types.js';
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
