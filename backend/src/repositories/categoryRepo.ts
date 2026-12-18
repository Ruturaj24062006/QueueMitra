import { query, withTransaction } from './db.js';
import { ConflictError, NotFoundError } from '../utils/errors.js';

export interface ServiceCategoryRecord {
  id: string;
  code: string;
  displayName: string;
  description: string | null;
  iconName: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

interface CategoryRow {
  id: string;
  code: string;
  display_name: string;
  description: string | null;
  icon_name: string | null;
  is_active: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

function toIso(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : String(v);
}

function mapCategory(row: CategoryRow): ServiceCategoryRecord {
  return {
    id: row.id,
    code: row.code,
    displayName: row.display_name,
    description: row.description,
    iconName: row.icon_name,
    isActive: Boolean(row.is_active),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export async function listServiceCategories(activeOnly = true): Promise<ServiceCategoryRecord[]> {
  const whereClause = activeOnly ? 'WHERE is_active = true' : '';
  const res = await query<CategoryRow>(
    `SELECT * FROM service_categories ${whereClause} ORDER BY display_name ASC`
  );
  return res.rows.map(mapCategory);
}

export async function isActiveServiceCategory(code: string): Promise<boolean> {
  const res = await query<{ exists: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM service_categories WHERE code = $1 AND is_active = true) AS exists`,
    [code]
  );
  return Boolean(res.rows[0]?.exists);
}

export async function createServiceCategory(
  input: {
    code: string;
    displayName: string;
    description?: string;
    iconName?: string;
  },
  actorUserId: string
): Promise<ServiceCategoryRecord> {
  return withTransaction(async (client) => {
    try {
      const res = await client.query<CategoryRow>(
        `
        INSERT INTO service_categories (code, display_name, description, icon_name, is_active)
        VALUES ($1, $2, $3, $4, true)
        RETURNING *
        `,
        [
          input.code.toUpperCase(),
          input.displayName.trim(),
          input.description?.trim() || null,
          input.iconName?.trim() || null,
        ]
      );

      const created = mapCategory(res.rows[0]);
      await client.query(
        `
        INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
        VALUES ($1, 'CATEGORY_CREATED', 'SERVICE_CATEGORY', $2, $3::jsonb)
        `,
        [actorUserId, created.id, JSON.stringify({ code: created.code, displayName: created.displayName })]
      );
      return created;
    } catch (err: unknown) {
      const pgCode =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (pgCode === '23505') {
        throw new ConflictError(`Category code '${input.code.toUpperCase()}' already exists`);
      }
      throw err;
    }
  });
}

export async function updateServiceCategory(
  code: string,
  input: {
    displayName?: string;
    description?: string | null;
    iconName?: string | null;
    isActive?: boolean;
  },
  actorUserId: string
): Promise<ServiceCategoryRecord> {
  return withTransaction(async (client) => {
    const normalizedCode = code.trim().toUpperCase();
    const existing = await client.query<CategoryRow>(
      `SELECT * FROM service_categories WHERE code = $1 FOR UPDATE`,
      [normalizedCode]
    );
    if (existing.rows.length === 0) {
      throw new NotFoundError(`Category '${normalizedCode}' not found`);
    }

    const row = existing.rows[0];
    const nextDisplayName = input.displayName !== undefined ? input.displayName.trim() : row.display_name;
    const nextDescription =
      input.description !== undefined ? input.description?.trim() || null : row.description;
    const nextIconName =
      input.iconName !== undefined ? input.iconName?.trim() || null : row.icon_name;
    const nextIsActive = input.isActive !== undefined ? input.isActive : row.is_active;

    const updated = await client.query<CategoryRow>(
      `
      UPDATE service_categories
      SET display_name = $2,
          description = $3,
          icon_name = $4,
          is_active = $5,
          updated_at = NOW()
      WHERE code = $1
      RETURNING *
      `,
      [normalizedCode, nextDisplayName, nextDescription, nextIconName, nextIsActive]
    );

    const mapped = mapCategory(updated.rows[0]);
    await client.query(
      `
      INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
      VALUES ($1, 'CATEGORY_UPDATED', 'SERVICE_CATEGORY', $2, $3::jsonb)
      `,
      [actorUserId, mapped.id, JSON.stringify({ code: mapped.code, isActive: mapped.isActive })]
    );
    return mapped;
  });
}

export async function deactivateServiceCategory(
  code: string,
  actorUserId: string
): Promise<ServiceCategoryRecord> {
  return updateServiceCategory(code, { isActive: false }, actorUserId);
}
