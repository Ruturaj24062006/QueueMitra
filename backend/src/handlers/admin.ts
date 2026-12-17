import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import {
  requireActiveUser,
  type AuthorizedUserContext,
} from '../middleware/auth.js';
import {
  approveFacility,
  getFacilityByIdForAdmin,
  listFacilitiesForAdmin,
  rejectFacility,
} from '../repositories/facilityRepo.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { fromError, ok } from '../utils/response.js';
import { parseWithSchema, uuidSchema } from '../validators/common.js';
import {
  adminFacilityStatusFilterSchema,
  rejectFacilitySchema,
} from '../validators/facility.js';

export interface AdminHandlerDeps {
  requireAdmin?: (
    event: APIGatewayProxyEventV2WithJWTAuthorizer
  ) => Promise<AuthorizedUserContext>;
  listFacilitiesForAdmin?: typeof listFacilitiesForAdmin;
  getFacilityByIdForAdmin?: typeof getFacilityByIdForAdmin;
  approveFacility?: typeof approveFacility;
  rejectFacility?: typeof rejectFacility;
}

function parseJsonBody(rawBody: string | undefined): unknown {
  if (!rawBody) {
    throw new ValidationError('Request body is required');
  }
  try {
    return JSON.parse(rawBody);
  } catch {
    throw new ValidationError('Request body must be valid JSON');
  }
}

export async function listAdminFacilitiesHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AdminHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const resolveAdmin =
      deps.requireAdmin ??
      ((ev: APIGatewayProxyEventV2WithJWTAuthorizer) => requireActiveUser(ev, ['ADMIN']));
    await resolveAdmin(event);

    const statusParam = event.queryStringParameters?.status;
    const status = parseWithSchema(adminFacilityStatusFilterSchema, statusParam);

    const listFn = deps.listFacilitiesForAdmin ?? listFacilitiesForAdmin;
    const facilities = await listFn(status);

    return ok({ facilities }, 'Facilities fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function getAdminFacilityHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AdminHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const resolveAdmin =
      deps.requireAdmin ??
      ((ev: APIGatewayProxyEventV2WithJWTAuthorizer) => requireActiveUser(ev, ['ADMIN']));
    await resolveAdmin(event);

    const facilityId = parseWithSchema(uuidSchema, event.pathParameters?.id);
    const getFn = deps.getFacilityByIdForAdmin ?? getFacilityByIdForAdmin;
    const facility = await getFn(facilityId);

    return ok(facility, 'Facility details fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function approveFacilityHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AdminHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const resolveAdmin =
      deps.requireAdmin ??
      ((ev: APIGatewayProxyEventV2WithJWTAuthorizer) => requireActiveUser(ev, ['ADMIN']));
    const { dbUser } = await resolveAdmin(event);

    const facilityId = parseWithSchema(uuidSchema, event.pathParameters?.id);
    const approveFn = deps.approveFacility ?? approveFacility;
    const facility = await approveFn(facilityId, dbUser.id);

    logger.info('Facility approved by admin', {
      facilityId,
      adminUserId: dbUser.id,
    });

    return ok(facility, 'Facility approved successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function rejectFacilityHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AdminHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const resolveAdmin =
      deps.requireAdmin ??
      ((ev: APIGatewayProxyEventV2WithJWTAuthorizer) => requireActiveUser(ev, ['ADMIN']));
    const { dbUser } = await resolveAdmin(event);

    const facilityId = parseWithSchema(uuidSchema, event.pathParameters?.id);
    const { reason } = parseWithSchema(rejectFacilitySchema, parseJsonBody(event.body));
    const rejectFn = deps.rejectFacility ?? rejectFacility;
    const facility = await rejectFn(facilityId, dbUser.id, reason);

    logger.info('Facility rejected by admin', {
      facilityId,
      adminUserId: dbUser.id,
    });

    return ok(facility, 'Facility rejected successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function handler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AdminHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  const method = event.requestContext?.http?.method?.toUpperCase();
  const path = event.rawPath ?? '';

  if (method === 'GET' && path.endsWith('/facilities')) {
    return listAdminFacilitiesHandler(event, deps);
  }
  if (method === 'POST' && /\/facilities\/[^/]+\/approve$/.test(path)) {
    return approveFacilityHandler(event, deps);
  }
  if (method === 'POST' && /\/facilities\/[^/]+\/reject$/.test(path)) {
    return rejectFacilityHandler(event, deps);
  }
  if (method === 'GET' && /\/facilities\/[^/]+$/.test(path)) {
    return getAdminFacilityHandler(event, deps);
  }

  return fromError(new NotFoundError('Admin endpoint not found'));
}
