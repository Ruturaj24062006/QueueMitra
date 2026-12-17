import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { USER_ROLES, type AuthenticatedUser, type UserRole } from '../types.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';

type JwtClaims = Record<string, string | number | boolean | string[] | undefined>;

function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (USER_ROLES as readonly string[]).includes(value);
}

function extractRolesFromClaims(claims: JwtClaims): UserRole[] {
  const rawGroups = claims['cognito:groups'];
  const roles: UserRole[] = [];

  if (Array.isArray(rawGroups)) {
    for (const group of rawGroups) {
      if (isUserRole(group) && !roles.includes(group)) {
        roles.push(group);
      }
    }
  } else if (typeof rawGroups === 'string') {
    for (const part of rawGroups.split(',')) {
      const trimmed = part.trim();
      if (isUserRole(trimmed) && !roles.includes(trimmed)) {
        roles.push(trimmed);
      }
    }
  }

  const customRole = claims['custom:role'];
  if (isUserRole(customRole) && !roles.includes(customRole)) {
    roles.push(customRole);
  }

  return roles;
}

function resolvePrimaryRole(groups: UserRole[]): UserRole | null {
  if (groups.includes('ADMIN')) return 'ADMIN';
  if (groups.includes('OFFICER')) return 'OFFICER';
  if (groups.includes('CITIZEN')) return 'CITIZEN';
  return null;
}

export function extractAuthenticatedUser(
  event: APIGatewayProxyEventV2WithJWTAuthorizer
): AuthenticatedUser {
  const claims = event.requestContext?.authorizer?.jwt?.claims as JwtClaims | undefined;

  if (!claims) {
    throw new UnauthorizedError('Missing JWT authorizer context');
  }

  const sub = claims.sub;
  if (typeof sub !== 'string' || sub.trim().length === 0) {
    throw new UnauthorizedError('Authenticated user identifier is missing');
  }

  const groups = extractRolesFromClaims(claims);
  const primaryRole = resolvePrimaryRole(groups);

  if (!primaryRole) {
    throw new ForbiddenError('No valid QueueMitra role assigned to user');
  }

  const email = typeof claims.email === 'string' ? claims.email : undefined;

  return {
    userId: sub,
    ...(email ? { email } : {}),
    role: primaryRole,
    groups,
  };
}

export function requireRole(
  user: AuthenticatedUser,
  allowedRoles: readonly UserRole[]
): void {
  const hasAllowedRole =
    allowedRoles.includes(user.role) ||
    user.groups.some((group) => allowedRoles.includes(group));

  if (!hasAllowedRole) {
    throw new ForbiddenError(
      `Role ${user.role} is not authorized to access this resource`
    );
  }
}

export function authorizeRequest(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  allowedRoles?: readonly UserRole[]
): AuthenticatedUser {
  const user = extractAuthenticatedUser(event);
  if (allowedRoles && allowedRoles.length > 0) {
    requireRole(user, allowedRoles);
  }
  return user;
}
