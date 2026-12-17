import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import {
  getPublicFacilityById,
  getPublicFacilityOperatingHours,
  getPublicServiceQueueToday,
  listPublicFacilities,
  listPublicFacilityServices,
} from '../repositories/publicRepo.js';
import { NotFoundError } from '../utils/errors.js';
import { fromError, ok } from '../utils/response.js';
import { parseWithSchema, uuidSchema } from '../validators/common.js';
import { publicFacilitiesQuerySchema } from '../validators/service.js';

export interface PublicHandlerDeps {
  listPublicFacilities?: typeof listPublicFacilities;
  getPublicFacilityById?: typeof getPublicFacilityById;
  listPublicFacilityServices?: typeof listPublicFacilityServices;
  getPublicFacilityOperatingHours?: typeof getPublicFacilityOperatingHours;
  getPublicServiceQueueToday?: typeof getPublicServiceQueueToday;
}

export async function listPublicFacilitiesHandler(
  event: APIGatewayProxyEventV2,
  deps: PublicHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const filters = parseWithSchema(
      publicFacilitiesQuerySchema,
      event.queryStringParameters ?? {}
    );
    const listFn = deps.listPublicFacilities ?? listPublicFacilities;
    const result = await listFn({
      ...filters,
      page: filters.page ?? 1,
      limit: filters.limit ?? 12,
    });
    return ok(result, 'Public facilities fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function getPublicFacilityHandler(
  event: APIGatewayProxyEventV2,
  deps: PublicHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const facilityId = parseWithSchema(uuidSchema, event.pathParameters?.facilityId);
    const getFn = deps.getPublicFacilityById ?? getPublicFacilityById;
    const facility = await getFn(facilityId);
    return ok(facility, 'Facility details fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function listPublicFacilityServicesHandler(
  event: APIGatewayProxyEventV2,
  deps: PublicHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const facilityId = parseWithSchema(uuidSchema, event.pathParameters?.facilityId);
    const listFn = deps.listPublicFacilityServices ?? listPublicFacilityServices;
    const services = await listFn(facilityId);
    return ok({ services }, 'Facility services fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function getPublicFacilityOperatingHoursHandler(
  event: APIGatewayProxyEventV2,
  deps: PublicHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const facilityId = parseWithSchema(uuidSchema, event.pathParameters?.facilityId);
    const getFn = deps.getPublicFacilityOperatingHours ?? getPublicFacilityOperatingHours;
    const operatingHours = await getFn(facilityId);
    return ok({ operatingHours }, 'Operating hours fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function getPublicServiceQueueTodayHandler(
  event: APIGatewayProxyEventV2,
  deps: PublicHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const serviceId = parseWithSchema(uuidSchema, event.pathParameters?.serviceId);
    const getFn = deps.getPublicServiceQueueToday ?? getPublicServiceQueueToday;
    const availability = await getFn(serviceId);
    return ok(availability, 'Queue availability fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function handler(
  event: APIGatewayProxyEventV2,
  deps: PublicHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  const method = event.requestContext?.http?.method?.toUpperCase();
  const path = event.rawPath ?? '';

  if (method === 'GET' && path.endsWith('/facilities')) {
    return listPublicFacilitiesHandler(event, deps);
  }
  if (method === 'GET' && /\/facilities\/[^/]+\/services$/.test(path)) {
    return listPublicFacilityServicesHandler(event, deps);
  }
  if (method === 'GET' && /\/facilities\/[^/]+\/operating-hours$/.test(path)) {
    return getPublicFacilityOperatingHoursHandler(event, deps);
  }
  if (method === 'GET' && /\/services\/[^/]+\/queue\/today$/.test(path)) {
    return getPublicServiceQueueTodayHandler(event, deps);
  }
  if (method === 'GET' && /\/facilities\/[^/]+$/.test(path)) {
    return getPublicFacilityHandler(event, deps);
  }

  return fromError(new NotFoundError('Public endpoint not found'));
}
