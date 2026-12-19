import { describe, expect, it, vi } from 'vitest';
import { handler, type BootstrapAdminDeps } from '../../backend/src/handlers/bootstrapAdmin.js';
import { ConflictError, ValidationError } from '../../backend/src/utils/errors.js';

describe('Temporary Admin Bootstrap Lambda Handler', () => {
  it('creates an ADMIN user when payload is valid and no email conflict exists', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: '00000000-0000-4000-8000-000000000001',
            cognito_sub: 'sub-admin-test-001',
            full_name: 'Test Platform Admin',
            email: 'admin.test@example.invalid',
            phone: null,
            role: 'ADMIN',
            is_active: true,
          },
        ],
      });

    const deps: BootstrapAdminDeps = {
      runInTransaction: async (fn) => fn({ query } as never),
    };

    const result = await handler(
      {
        cognitoSub: 'sub-admin-test-001',
        email: 'Admin.Test@example.invalid',
        fullName: 'Test Platform Admin',
      },
      deps
    );

    expect(result).toEqual({
      ok: true,
      user: {
        id: '00000000-0000-4000-8000-000000000001',
        cognitoSub: 'sub-admin-test-001',
        fullName: 'Test Platform Admin',
        email: 'admin.test@example.invalid',
        phone: null,
        role: 'ADMIN',
        isActive: true,
      },
    });
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1][1]).toEqual([
      'sub-admin-test-001',
      'Test Platform Admin',
      'admin.test@example.invalid',
      null,
    ]);
  });

  it('updates existing record when cognito_sub already exists', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [{ id: '00000000-0000-4000-8000-000000000002', cognito_sub: 'sub-admin-test-002' }],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: '00000000-0000-4000-8000-000000000002',
            cognito_sub: 'sub-admin-test-002',
            full_name: 'Updated Admin Name',
            email: 'admin2.test@example.invalid',
            phone: '+919999999999',
            role: 'ADMIN',
            is_active: true,
          },
        ],
      });

    const deps: BootstrapAdminDeps = {
      runInTransaction: async (fn) => fn({ query } as never),
    };

    const result = await handler(
      {
        cognitoSub: 'sub-admin-test-002',
        email: 'admin2.test@example.invalid',
        fullName: 'Updated Admin Name',
        phone: '+919999999999',
      },
      deps
    );

    expect(result.ok).toBe(true);
    expect(result.user.role).toBe('ADMIN');
    expect(result.user.isActive).toBe(true);
    expect(result.user.phone).toBe('+919999999999');
  });

  it('rejects with ConflictError when email belongs to a different cognito_sub', async () => {
    const query = vi.fn().mockResolvedValueOnce({
      rows: [{ id: '00000000-0000-4000-8000-000000000003', cognito_sub: 'sub-other-user' }],
    });

    const deps: BootstrapAdminDeps = {
      runInTransaction: async (fn) => fn({ query } as never),
    };

    await expect(
      handler(
        {
          cognitoSub: 'sub-new-admin',
          email: 'existing.user@example.invalid',
          fullName: 'Another Admin',
        },
        deps
      )
    ).rejects.toThrow(ConflictError);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid input with ValidationError before touching the database', async () => {
    const runInTransaction = vi.fn();

    await expect(
      handler(
        {
          cognitoSub: '',
          email: 'not-an-email',
          fullName: 'A'.repeat(151),
        },
        { runInTransaction }
      )
    ).rejects.toThrow(ValidationError);

    expect(runInTransaction).not.toHaveBeenCalled();
  });

  it('propagates database errors without swallowing them', async () => {
    const deps: BootstrapAdminDeps = {
      runInTransaction: async () => {
        throw new Error('connection timeout');
      },
    };

    await expect(
      handler(
        {
          cognitoSub: 'sub-admin-test-005',
          email: 'admin5.test@example.invalid',
          fullName: 'Admin Five',
        },
        deps
      )
    ).rejects.toThrow('connection timeout');
  });
});
