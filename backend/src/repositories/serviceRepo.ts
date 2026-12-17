import type { QueryResult, QueryResultRow } from 'pg';
import { query, withTransaction } from './db.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../utils/errors.js';
import type {
  CreateServiceInput,
  DayOfWeek,
  OperatingHourEntryInput,
  UpdateServiceInput,
} from '../validators/service.js';

export interface ServiceRecord {
  id: string;
  facilityId: string;
  name: string;
  description: string | null;
  averageServiceMinutes: number;
  dailyCapacity: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OperatingHourRecord {
  id: string;
  facilityId: string;
  dayOfWeek: DayOfWeek;
  openingTime: string | null;
  closingTime: string | null;
  isClosed: boolean;
}

interface ServiceRow {
  id: string;
  facility_id: string;
  name: string;
  description: string | null;
  average_service_minutes: number;
  daily_capacity: number;
  is_active: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

interface OperatingHourRow {
  id: string;
  facility_id: string;
  day_of_week: DayOfWeek;
  opening_time: string | null;
  closing_time: string | null;
  is_closed: boolean;
}

interface FacilityAuthRow {
  id: string;
  approval_status: string;
  created_by: string;
  is_assigned: boolean;
}

function toIso(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : String(v);
}

function mapServiceRow(row: ServiceRow): ServiceRecord {
  return {
    id: row.id,
    facilityId: row.facility_id,
    name: row.name,
    description: row.description,
    averageServiceMinutes: row.average_service_minutes,
    dailyCapacity: row.daily_capacity,
    isActive: row.is_active,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function formatTimeHHMM(val: string | null): string | null {
  if (!val) return null;
  return val.slice(0, 5);
}

function mapOperatingHourRow(row: OperatingHourRow): OperatingHourRecord {
  return {
    id: row.id,
    facilityId: row.facility_id,
    dayOfWeek: row.day_of_week,
    openingTime: formatTimeHHMM(row.opening_time),
    closingTime: formatTimeHHMM(row.closing_time),
    isClosed: row.is_closed,
  };
}

type SimpleQueryable = {
  query: <T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: readonly unknown[]
  ) => Promise<QueryResult<T>>;
};

async function assertAuthorizedApprovedFacility(
  client: SimpleQueryable,
  facilityId: string,
  officerUserId: string
): Promise<void> {
  const res = await client.query<FacilityAuthRow>(
    `
    SELECT
      f.id,
      f.approval_status,
      f.created_by,
      EXISTS (
        SELECT 1 FROM facility_officers fo
        WHERE fo.facility_id = f.id
          AND fo.officer_user_id = $2
          AND fo.status = 'ACTIVE'
      ) AS is_assigned
    FROM facilities f
    WHERE f.id = $1
    LIMIT 1
    `,
    [facilityId, officerUserId]
  );

  if (res.rows.length === 0) {
    throw new NotFoundError('Facility not found');
  }

  const facility = res.rows[0];
  if (facility.created_by !== officerUserId && !facility.is_assigned) {
    throw new ForbiddenError('You are not authorized to manage this facility');
  }

  if (facility.approval_status !== 'APPROVED') {
    throw new ForbiddenError(
      'Facility must be approved before managing services or operating hours'
    );
  }
}

async function writeServiceAuditLog(
  client: SimpleQueryable,
  actorUserId: string,
  action: string,
  entityType: 'SERVICE' | 'FACILITY',
  entityId: string,
  metadata: Record<string, unknown>
): Promise<void> {
  await client.query(
    `
    INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
    VALUES ($1, $2, $3, $4, $5::jsonb)
    `,
    [actorUserId, action, entityType, entityId, JSON.stringify(metadata)]
  );
}

export async function createService(
  facilityId: string,
  officerUserId: string,
  input: CreateServiceInput,
  txRunner = withTransaction
): Promise<ServiceRecord> {
  return txRunner(async (client) => {
    await assertAuthorizedApprovedFacility(client, facilityId, officerUserId);

    try {
      const res = await client.query<ServiceRow>(
        `
        INSERT INTO services (
          facility_id, name, description, average_service_minutes, daily_capacity, is_active
        )
        VALUES ($1, $2, $3, $4, $5, TRUE)
        RETURNING *
        `,
        [
          facilityId,
          input.name,
          input.description ?? null,
          input.averageServiceMinutes,
          input.dailyCapacity,
        ]
      );

      const created = mapServiceRow(res.rows[0]);
      await writeServiceAuditLog(client, officerUserId, 'SERVICE_CREATED', 'SERVICE', created.id, {
        facilityId,
        name: created.name,
      });
      return created;
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code === '23505') {
        throw new ConflictError('A service with this name already exists at this facility');
      }
      throw err;
    }
  });
}

export async function listFacilityServicesForOfficer(
  facilityId: string,
  officerUserId: string
): Promise<ServiceRecord[]> {
  await assertAuthorizedApprovedFacility({ query }, facilityId, officerUserId);

  const res = await query<ServiceRow>(
    'SELECT * FROM services WHERE facility_id = $1 ORDER BY created_at ASC',
    [facilityId]
  );

  return res.rows.map(mapServiceRow);
}

export async function updateService(
  serviceId: string,
  officerUserId: string,
  updates: UpdateServiceInput,
  txRunner = withTransaction
): Promise<ServiceRecord> {
  return txRunner(async (client) => {
    const existing = await client.query<ServiceRow>(
      'SELECT * FROM services WHERE id = $1 LIMIT 1',
      [serviceId]
    );
    if (existing.rows.length === 0) {
      throw new NotFoundError('Service not found');
    }

    const service = existing.rows[0];
    await assertAuthorizedApprovedFacility(client, service.facility_id, officerUserId);

    try {
      const res = await client.query<ServiceRow>(
        `
        UPDATE services
        SET name = COALESCE($2, name),
            description = CASE WHEN $3::boolean THEN $4 ELSE description END,
            average_service_minutes = COALESCE($5, average_service_minutes),
            daily_capacity = COALESCE($6, daily_capacity),
            is_active = COALESCE($7, is_active),
            updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [
          serviceId,
          updates.name ?? null,
          updates.description !== undefined,
          updates.description ?? null,
          updates.averageServiceMinutes ?? null,
          updates.dailyCapacity ?? null,
          updates.isActive ?? null,
        ]
      );

      const updated = mapServiceRow(res.rows[0]);
      await writeServiceAuditLog(client, officerUserId, 'SERVICE_UPDATED', 'SERVICE', serviceId, {
        facilityId: service.facility_id,
        updates,
      });
      return updated;
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code === '23505') {
        throw new ConflictError('A service with this name already exists at this facility');
      }
      throw err;
    }
  });
}

export async function deactivateService(
  serviceId: string,
  officerUserId: string,
  txRunner = withTransaction
): Promise<ServiceRecord> {
  return txRunner(async (client) => {
    const existing = await client.query<ServiceRow>(
      'SELECT * FROM services WHERE id = $1 LIMIT 1',
      [serviceId]
    );
    if (existing.rows.length === 0) {
      throw new NotFoundError('Service not found');
    }

    const service = existing.rows[0];
    await assertAuthorizedApprovedFacility(client, service.facility_id, officerUserId);

    const res = await client.query<ServiceRow>(
      `
      UPDATE services
      SET is_active = FALSE, updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [serviceId]
    );

    const updated = mapServiceRow(res.rows[0]);
    await writeServiceAuditLog(
      client,
      officerUserId,
      'SERVICE_DEACTIVATED',
      'SERVICE',
      serviceId,
      { facilityId: service.facility_id }
    );
    return updated;
  });
}

export async function upsertOperatingHours(
  facilityId: string,
  officerUserId: string,
  entries: readonly OperatingHourEntryInput[],
  txRunner = withTransaction
): Promise<OperatingHourRecord[]> {
  return txRunner(async (client) => {
    await assertAuthorizedApprovedFacility(client, facilityId, officerUserId);

    const saved: OperatingHourRecord[] = [];
    for (const entry of entries) {
      const openTime = entry.isClosed ? null : entry.openingTime ?? null;
      const closeTime = entry.isClosed ? null : entry.closingTime ?? null;

      const res = await client.query<OperatingHourRow>(
        `
        INSERT INTO facility_operating_hours (
          facility_id, day_of_week, opening_time, closing_time, is_closed
        )
        VALUES ($1, $2, $3::time, $4::time, $5)
        ON CONFLICT (facility_id, day_of_week) DO UPDATE
          SET opening_time = EXCLUDED.opening_time,
              closing_time = EXCLUDED.closing_time,
              is_closed = EXCLUDED.is_closed,
              updated_at = NOW()
        RETURNING *
        `,
        [facilityId, entry.dayOfWeek, openTime, closeTime, entry.isClosed]
      );
      saved.push(mapOperatingHourRow(res.rows[0]));
    }

    await writeServiceAuditLog(
      client,
      officerUserId,
      'OPERATING_HOURS_UPDATED',
      'FACILITY',
      facilityId,
      { daysUpdated: entries.length }
    );

    return saved;
  });
}

export async function getOperatingHoursForOfficer(
  facilityId: string,
  officerUserId: string
): Promise<OperatingHourRecord[]> {
  await assertAuthorizedApprovedFacility({ query }, facilityId, officerUserId);

  const res = await query<OperatingHourRow>(
    `
    SELECT * FROM facility_operating_hours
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

  return res.rows.map(mapOperatingHourRow);
}
