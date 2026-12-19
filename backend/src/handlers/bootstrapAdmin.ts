import type { PoolClient } from 'pg';
import { z } from 'zod';
import { withTransaction } from '../repositories/db.js';
import { ConflictError, ValidationError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

export const bootstrapAdminSchema = z.object({
  cognitoSub: z
    .string()
    .trim()
    .min(1, 'cognitoSub is required')
    .max(128, 'cognitoSub must be at most 128 characters'),
  email: z
    .string()
    .trim()
    .email('Valid email is required')
    .max(255, 'email must be at most 255 characters')
    .transform((v) => v.toLowerCase()),
  fullName: z
    .string()
    .trim()
    .min(1, 'fullName is required')
    .max(150, 'fullName must be at most 150 characters'),
  phone: z
    .union([z.string().trim().min(1, 'phone cannot be empty').max(20, 'phone must be at most 20 characters'), z.null()])
    .optional()
    .transform((v) => (v === undefined ? null : v)),
});

export type BootstrapAdminInput = z.infer<typeof bootstrapAdminSchema>;

export interface BootstrapAdminUser {
  id: string;
  cognitoSub: string;
  fullName: string;
  email: string;
  phone: string | null;
  role: 'ADMIN';
  isActive: boolean;
}

export interface BootstrapAdminResult {
  ok: true;
  user: BootstrapAdminUser;
}

export interface BootstrapAdminDeps {
  runInTransaction?: <T>(fn: (client: Pick<PoolClient, 'query'>) => Promise<T>) => Promise<T>;
}

interface ExistingEmailRow {
  id: string;
  cognito_sub: string;
}

interface UpsertedAdminRow {
  id: string;
  cognito_sub: string;
  full_name: string;
  email: string;
  phone: string | null;
  role: 'ADMIN';
  is_active: boolean;
}

/**
 * Temporary one-time AWS Lambda handler to insert or promote the initial
 * Cognito-backed ADMIN user in PostgreSQL inside the private VPC.
 */
export async function handler(
  event: unknown,
  deps: BootstrapAdminDeps = {}
): Promise<BootstrapAdminResult> {
  const parsed = bootstrapAdminSchema.safeParse(event);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'payload'}: ${issue.message}`)
      .join('; ');
    throw new ValidationError(`Invalid admin bootstrap payload: ${details}`);
  }

  const input = parsed.data;
  const runInTransaction = deps.runInTransaction ?? ((fn) => withTransaction(fn));

  try {
    const user = await runInTransaction(async (client) => {
      const existingByEmail = await client.query<ExistingEmailRow>(
        'SELECT id, cognito_sub FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1',
        [input.email]
      );

      if (
        existingByEmail.rows.length > 0 &&
        existingByEmail.rows[0].cognito_sub !== input.cognitoSub
      ) {
        throw new ConflictError(
          'Email already belongs to a different cognito_sub; refusing to overwrite existing user'
        );
      }

      const upserted = await client.query<UpsertedAdminRow>(
        `
        INSERT INTO users (cognito_sub, full_name, email, phone, role, is_active)
        VALUES ($1, $2, $3, $4, 'ADMIN', TRUE)
        ON CONFLICT (cognito_sub) DO UPDATE
          SET full_name = EXCLUDED.full_name,
              email = EXCLUDED.email,
              phone = EXCLUDED.phone,
              role = 'ADMIN',
              is_active = TRUE
        RETURNING id, cognito_sub, full_name, email, phone, role, is_active
        `,
        [input.cognitoSub, input.fullName, input.email, input.phone]
      );

      const row = upserted.rows[0];
      return {
        id: row.id,
        cognitoSub: row.cognito_sub,
        fullName: row.full_name,
        email: row.email,
        phone: row.phone,
        role: row.role,
        isActive: row.is_active,
      };
    });

    logger.info('Temporary admin bootstrap completed', {
      userId: user.id,
      role: user.role,
      isActive: user.isActive,
    });

    return { ok: true, user };
  } catch (err) {
    const pgCode = (err as { code?: string } | null)?.code;
    if (pgCode === '23505') {
      throw new ConflictError(
        'Email already belongs to a different cognito_sub; refusing to overwrite existing user'
      );
    }

    logger.error('Temporary admin bootstrap failed', {
      errorMessage: err instanceof Error ? err.message : 'Unknown error',
    });
    throw err;
  }
}
