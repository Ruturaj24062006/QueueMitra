import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import {
  requireActiveUser,
  type AuthorizedUserContext,
} from '../middleware/auth.js';
import {
  createFacility,
  getOfficerFacilityById,
  listOfficerFacilities,
} from '../repositories/facilityRepo.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { created, fromError, ok } from '../utils/response.js';
import { parseWithSchema, uuidSchema } from '../validators/common.js';
import { createFacilitySchema } from '../validators/facility.js';

export interface OfficerHandlerDeps {
  requireOfficer?: (
    event: APIGatewayProxyEventV2WithJWTAuthorizer
  ) => Promise<AuthorizedUserContext>;
  createFacility?: typeof createFacility;
  listOfficerFacilities?: typeof listOfficerFacilities;
  getOfficerFacilityById?: typeof getOfficerFacilityById;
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

export async function createFacilityHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const resolveOfficer =
      deps.requireOfficer ??
      ((ev: APIGatewayProxyEventV2WithJWTAuthorizer) => requireActiveUser(ev, ['OFFICER']));
    const { dbUser } = await resolveOfficer(event);

    const input = parseWithSchema(createFacilitySchema, parseJsonBody(event.body));
    const createFn = deps.createFacility ?? createFacility;

    const facility = await createFn({
      ...input,
      createdBy: dbUser.id,
    });

    logger.info('Facility registration submitted', {
      facilityId: facility.id,
      officerUserId: dbUser.id,
      approvalStatus: facility.approvalStatus,
    });

    return created(
      facility,
      'Facility registration submitted and is pending administrator approval'
    );
  } catch (error) {
    return fromError(error);
  }
}

export async function listOfficerFacilitiesHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const resolveOfficer =
      deps.requireOfficer ??
      ((ev: APIGatewayProxyEventV2WithJWTAuthorizer) => requireActiveUser(ev, ['OFFICER']));
    const { dbUser } = await resolveOfficer(event);

    const listFn = deps.listOfficerFacilities ?? listOfficerFacilities;
    const facilities = await listFn(dbUser.id);

    return ok({ facilities }, 'Officer facilities fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function getOfficerFacilityHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const resolveOfficer =
      deps.requireOfficer ??
      ((ev: APIGatewayProxyEventV2WithJWTAuthorizer) => requireActiveUser(ev, ['OFFICER']));
    const { dbUser } = await resolveOfficer(event);

    const facilityId = parseWithSchema(uuidSchema, event.pathParameters?.id);
    const getFn = deps.getOfficerFacilityById ?? getOfficerFacilityById;
    const facility = await getFn(facilityId, dbUser.id);

    return ok(facility, 'Facility fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function handler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  const method = event.requestContext?.http?.method?.toUpperCase();
  const path = event.rawPath ?? '';

  if (method === 'POST' && path.endsWith('/facilities')) {
    return createFacilityHandler(event, deps);
  }
  if (method === 'GET' && path.endsWith('/facilities')) {
    return listOfficerFacilitiesHandler(event, deps);
  }
  if (method === 'GET' && /\/facilities\/[^/]+$/.test(path)) {
    return getOfficerFacilityHandler(event, deps);
  }

  return fromError(new NotFoundError('Officer endpoint not found'));
}
