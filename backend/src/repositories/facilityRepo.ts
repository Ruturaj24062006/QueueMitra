import type { PoolClient } from 'pg';
import { query, withTransaction } from './db.js';
import type {
  FacilityApprovalStatus,
  FacilityCategory,
  FacilityOperatingStatus,
} from '../types.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../utils/errors.js';

export interface FacilityRecord {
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
  hasIndoorWaiting: boolean;
  approvalStatus: FacilityApprovalStatus;
  operatingStatus: FacilityOperatingStatus;
  createdBy: string;
  approvedBy: string | null;
  approvedAt: string | null;
  rejectionReason: string | null;
  rejectedBy: string | null;
  rejectedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OfficerFacilityRecord extends FacilityRecord {
  accessType: 'OWNER' | 'ASSIGNED';
}

interface FacilityRow {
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
  has_indoor_waiting?: boolean;
  approval_status: FacilityApprovalStatus;
  operating_status: FacilityOperatingStatus;
  created_by: string;
  approved_by: string | null;
  approved_at: Date | string | null;
  rejection_reason: string | null;
  rejected_by: string | null;
  rejected_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
  access_type?: 'OWNER' | 'ASSIGNED';
}

function toIso(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  return val instanceof Date ? val.toISOString() : String(val);
}

function mapFacilityRow(row: FacilityRow): FacilityRecord {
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
    hasIndoorWaiting: Boolean(row.has_indoor_waiting),
    approvalStatus: row.approval_status,
    operatingStatus: row.operating_status,
    createdBy: row.created_by,
    approvedBy: row.approved_by,
    approvedAt: toIso(row.approved_at),
    rejectionReason: row.rejection_reason,
    rejectedBy: row.rejected_by,
    rejectedAt: toIso(row.rejected_at),
    createdAt: toIso(row.created_at) ?? '',
    updatedAt: toIso(row.updated_at) ?? '',
  };
}

export interface CreateFacilityRepoInput {
  name: string;
  category: FacilityCategory;
  description?: string;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  latitude?: number;
  longitude?: number;
  hasIndoorWaiting?: boolean;
  createdBy: string;
}

export async function createFacility(
  input: CreateFacilityRepoInput
): Promise<FacilityRecord> {
  try {
    const res = await query<FacilityRow>(
      `
      INSERT INTO facilities (
        name, category, description, address, city, state, postal_code,
        latitude, longitude, has_indoor_waiting, approval_status, operating_status, created_by
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'PENDING', 'CLOSED', $11)
      RETURNING *
      `,
      [
        input.name,
        input.category,
        input.description ?? null,
        input.address,
        input.city,
        input.state,
        input.postalCode,
        input.latitude ?? null,
        input.longitude ?? null,
        input.hasIndoorWaiting ?? false,
        input.createdBy,
      ]
    );

    return mapFacilityRow(res.rows[0]);
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code: unknown }).code)
        : '';
    if (code === '23505') {
      throw new ConflictError('A facility with this name already exists in this city');
    }
    throw err;
  }
}

export async function listOfficerFacilities(
  officerUserId: string
): Promise<OfficerFacilityRecord[]> {
  const res = await query<FacilityRow>(
    `
    SELECT DISTINCT ON (f.id)
      f.*,
      CASE
        WHEN f.created_by = $1 THEN 'OWNER'
        ELSE 'ASSIGNED'
      END AS access_type
    FROM facilities f
    LEFT JOIN facility_officers fo
      ON fo.facility_id = f.id
      AND fo.officer_user_id = $1
      AND fo.status = 'ACTIVE'
    WHERE f.created_by = $1
       OR (fo.id IS NOT NULL AND f.approval_status = 'APPROVED')
    ORDER BY f.id, f.created_at DESC
    `,
    [officerUserId]
  );

  return res.rows.map((row) => ({
    ...mapFacilityRow(row),
    accessType: row.access_type ?? 'OWNER',
  }));
}

export async function getOfficerFacilityById(
  facilityId: string,
  officerUserId: string
): Promise<OfficerFacilityRecord> {
  const res = await query<FacilityRow>(
    `
    SELECT
      f.*,
      CASE
        WHEN f.created_by = $2 THEN 'OWNER'
        WHEN fo.id IS NOT NULL AND f.approval_status = 'APPROVED' THEN 'ASSIGNED'
        ELSE NULL
      END AS access_type
    FROM facilities f
    LEFT JOIN facility_officers fo
      ON fo.facility_id = f.id
      AND fo.officer_user_id = $2
      AND fo.status = 'ACTIVE'
    WHERE f.id = $1
    LIMIT 1
    `,
    [facilityId, officerUserId]
  );

  if (res.rows.length === 0) {
    throw new NotFoundError('Facility not found');
  }

  const row = res.rows[0];
  if (!row.access_type) {
    throw new ForbiddenError('You are not authorized to view this facility');
  }

  return {
    ...mapFacilityRow(row),
    accessType: row.access_type,
  };
}

export async function listFacilitiesForAdmin(
  status?: FacilityApprovalStatus
): Promise<FacilityRecord[]> {
  const res = status
    ? await query<FacilityRow>(
        'SELECT * FROM facilities WHERE approval_status = $1 ORDER BY created_at DESC',
        [status]
      )
    : await query<FacilityRow>('SELECT * FROM facilities ORDER BY created_at DESC');

  return res.rows.map(mapFacilityRow);
}

export async function getFacilityByIdForAdmin(facilityId: string): Promise<FacilityRecord> {
  const res = await query<FacilityRow>('SELECT * FROM facilities WHERE id = $1 LIMIT 1', [
    facilityId,
  ]);
  if (res.rows.length === 0) {
    throw new NotFoundError('Facility not found');
  }
  return mapFacilityRow(res.rows[0]);
}

async function insertFacilityAuditLog(
  client: Pick<PoolClient, 'query'>,
  input: {
    actorUserId: string;
    action: 'FACILITY_APPROVED' | 'FACILITY_REJECTED';
    facilityId: string;
    metadata: Record<string, unknown>;
  }
): Promise<void> {
  await client.query(
    `
    INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
    VALUES ($1, $2, 'FACILITY', $3, $4::jsonb)
    `,
    [input.actorUserId, input.action, input.facilityId, JSON.stringify(input.metadata)]
  );
}

export async function approveFacility(
  facilityId: string,
  adminUserId: string,
  txRunner = withTransaction
): Promise<FacilityRecord> {
  return txRunner(async (client) => {
    const existing = await client.query<FacilityRow>(
      'SELECT * FROM facilities WHERE id = $1 FOR UPDATE',
      [facilityId]
    );

    if (existing.rows.length === 0) {
      throw new NotFoundError('Facility not found');
    }

    const facility = existing.rows[0];
    if (facility.created_by === adminUserId) {
      throw new ForbiddenError('Creators cannot approve their own facility');
    }

    if (facility.approval_status === 'APPROVED') {
      throw new ConflictError('Facility is already approved');
    }

    const updated = await client.query<FacilityRow>(
      `
      UPDATE facilities
      SET approval_status = 'APPROVED',
          operating_status = 'OPEN',
          approved_by = $2,
          approved_at = NOW(),
          rejection_reason = NULL,
          rejected_by = NULL,
          rejected_at = NULL,
          updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [facilityId, adminUserId]
    );

    await insertFacilityAuditLog(client, {
      actorUserId: adminUserId,
      action: 'FACILITY_APPROVED',
      facilityId,
      metadata: {
        previousStatus: facility.approval_status,
        newStatus: 'APPROVED',
      },
    });

    return mapFacilityRow(updated.rows[0]);
  });
}

export async function rejectFacility(
  facilityId: string,
  adminUserId: string,
  reason: string,
  txRunner = withTransaction
): Promise<FacilityRecord> {
  return txRunner(async (client) => {
    const existing = await client.query<FacilityRow>(
      'SELECT * FROM facilities WHERE id = $1 FOR UPDATE',
      [facilityId]
    );

    if (existing.rows.length === 0) {
      throw new NotFoundError('Facility not found');
    }

    const facility = existing.rows[0];

    const updated = await client.query<FacilityRow>(
      `
      UPDATE facilities
      SET approval_status = 'REJECTED',
          rejection_reason = $2,
          rejected_by = $3,
          rejected_at = NOW(),
          updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [facilityId, reason, adminUserId]
    );

    await insertFacilityAuditLog(client, {
      actorUserId: adminUserId,
      action: 'FACILITY_REJECTED',
      facilityId,
      metadata: {
        previousStatus: facility.approval_status,
        newStatus: 'REJECTED',
        reason,
      },
    });

    return mapFacilityRow(updated.rows[0]);
  });
}
