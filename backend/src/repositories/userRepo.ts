import { query } from './db.js';
import type { UserRole } from '../types.js';

export interface UserProfileRecord {
  id: string;
  cognitoSub: string;
  fullName: string;
  email: string;
  phone: string | null;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

interface UserRow {
  id: string;
  cognito_sub: string;
  full_name: string;
  email: string;
  phone: string | null;
  role: UserRole;
  is_active: boolean;
  created_at: Date | string;
  updated_at: Date | string;
}

function mapUserRow(row: UserRow): UserProfileRecord {
  return {
    id: row.id,
    cognitoSub: row.cognito_sub,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    role: row.role,
    isActive: row.is_active,
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

export interface CreateUserProfileInput {
  cognitoSub: string;
  fullName: string;
  email: string;
  phone?: string;
  role: UserRole;
  isActive: boolean;
}

export async function findUserByCognitoSub(
  cognitoSub: string
): Promise<UserProfileRecord | null> {
  const res = await query<UserRow>(
    `
    SELECT id, cognito_sub, full_name, email, phone, role, is_active, created_at, updated_at
    FROM users
    WHERE cognito_sub = $1
    LIMIT 1
    `,
    [cognitoSub]
  );

  if (res.rows.length === 0) {
    return null;
  }

  return mapUserRow(res.rows[0]);
}

export async function createUserProfile(
  input: CreateUserProfileInput
): Promise<UserProfileRecord> {
  const res = await query<UserRow>(
    `
    INSERT INTO users (cognito_sub, full_name, email, phone, role, is_active)
    VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (cognito_sub) DO UPDATE
      SET full_name = EXCLUDED.full_name,
          email = EXCLUDED.email,
          phone = EXCLUDED.phone
    RETURNING id, cognito_sub, full_name, email, phone, role, is_active, created_at, updated_at
    `,
    [
      input.cognitoSub,
      input.fullName,
      input.email,
      input.phone ?? null,
      input.role,
      input.isActive,
    ]
  );

  return mapUserRow(res.rows[0]);
}

export async function updateUserProfile(
  cognitoSub: string,
  updates: { fullName?: string; phone?: string }
): Promise<UserProfileRecord | null> {
  const res = await query<UserRow>(
    `
    UPDATE users
    SET full_name = COALESCE($2, full_name),
        phone = COALESCE($3, phone)
    WHERE cognito_sub = $1
    RETURNING id, cognito_sub, full_name, email, phone, role, is_active, created_at, updated_at
    `,
    [cognitoSub, updates.fullName ?? null, updates.phone ?? null]
  );

  if (res.rows.length === 0) {
    return null;
  }

  return mapUserRow(res.rows[0]);
}

export async function recordAuthAuditLog(input: {
  actorUserId?: string;
  action: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  await query(
    `
    INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
    VALUES ($1, $2, 'USER', $3, $4::jsonb)
    `,
    [
      input.actorUserId ?? null,
      input.action,
      input.entityId ?? null,
      JSON.stringify(input.metadata ?? {}),
    ]
  );
}
