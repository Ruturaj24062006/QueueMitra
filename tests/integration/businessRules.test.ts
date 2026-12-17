import { describe, it, expect, vi } from 'vitest';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { requireActiveUser } from '../../backend/src/middleware/auth.js';
import {
  DEMO_FACILITIES,
  DEMO_SERVICES,
  DEMO_USERS,
} from '../../backend/src/db/seeder.js';
import { ForbiddenError } from '../../backend/src/utils/errors.js';

describe('Step 15: Critical Business Rules & Seed Data Integrity', () => {
  it('blocks inactive officers even when Cognito JWT claims include OFFICER group', async () => {
    const event = {
      requestContext: {
        authorizer: {
          jwt: {
            claims: {
              sub: 'sub-pending-officer',
              'cognito:groups': ['OFFICER'],
            },
            scopes: [],
          },
        },
      },
    } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

    await expect(
      requireActiveUser(event, ['OFFICER'], {
        findUser: vi.fn().mockResolvedValue({
          id: 'off-pending',
          cognitoSub: 'sub-pending-officer',
          fullName: 'Pending Officer',
          email: 'pending@example.in',
          phone: null,
          role: 'OFFICER',
          isActive: false, // DB is source of truth
          createdAt: '2026-12-17T00:00:00.000Z',
          updatedAt: '2026-12-17T00:00:00.000Z',
        }),
      })
    ).rejects.toThrow(ForbiddenError);
  });

  it('verifies seed data is fictional, has no passwords/secrets, and uses consistent demo identities', () => {
    expect(DEMO_USERS.length).toBe(6);
    expect(DEMO_FACILITIES.length).toBe(3);
    expect(DEMO_SERVICES.length).toBeGreaterThanOrEqual(3);

    for (const user of DEMO_USERS) {
      expect(user.email).toMatch(/@queuemitra\.example$/);
      expect(user.cognitoSub).toMatch(/^demo-/);
      expect('password' in user).toBe(false);
    }

    for (const facility of DEMO_FACILITIES) {
      expect(facility.name).toContain('(Demo)');
      expect(facility.address).toContain('(Fictional)');
    }
  });
});
