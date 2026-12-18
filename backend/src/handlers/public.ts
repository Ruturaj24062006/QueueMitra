import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { z } from 'zod';
import {
  listServiceCategories,
} from '../repositories/categoryRepo.js';
import {
  findAlternativeFacilities,
  getPublicFacilityById,
  getPublicFacilityOperatingHours,
  getPublicServiceQueueToday,
  listPublicFacilities,
  listPublicFacilityServices,
} from '../repositories/publicRepo.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { fromError, ok } from '../utils/response.js';
import { parseWithSchema, uuidSchema } from '../validators/common.js';
import { publicFacilitiesQuerySchema } from '../validators/service.js';

const alternativesQuerySchema = z.object({
  serviceId: uuidSchema,
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
  city: z.string().trim().max(100).optional(),
  radiusKm: z.coerce.number().min(1).max(100).default(25),
  limit: z.coerce.number().int().min(1).max(20).default(5),
});

export interface PublicHandlerDeps {
  listPublicFacilities?: typeof listPublicFacilities;
  getPublicFacilityById?: typeof getPublicFacilityById;
  listPublicFacilityServices?: typeof listPublicFacilityServices;
  getPublicFacilityOperatingHours?: typeof getPublicFacilityOperatingHours;
  getPublicServiceQueueToday?: typeof getPublicServiceQueueToday;
  findAlternativeFacilities?: typeof findAlternativeFacilities;
  listServiceCategories?: typeof listServiceCategories;
}

export async function listPublicCategoriesHandler(
  _event: APIGatewayProxyEventV2,
  deps: PublicHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const listFn = deps.listServiceCategories ?? listServiceCategories;
    const categories = await listFn(true);
    return ok({ categories }, 'Service categories fetched successfully');
  } catch (error) {
    return fromError(error);
  }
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

export async function listAlternativeFacilitiesHandler(
  event: APIGatewayProxyEventV2,
  deps: PublicHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const q = parseWithSchema(
      alternativesQuerySchema,
      event.queryStringParameters ?? {}
    );

    if (
      (q.latitude !== undefined && q.longitude === undefined) ||
      (q.longitude !== undefined && q.latitude === undefined)
    ) {
      throw new ValidationError('Both latitude and longitude must be provided together');
    }

    const findFn = deps.findAlternativeFacilities ?? findAlternativeFacilities;
    const result = await findFn({
      serviceId: q.serviceId,
      latitude: q.latitude,
      longitude: q.longitude,
      city: q.city,
      radiusKm: q.radiusKm,
      limit: q.limit,
    });

    return ok(
      result,
      result.alternatives.length > 0
        ? 'Alternative facilities found'
        : 'No open alternative facilities with available tokens were found'
    );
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

  if (method === 'GET' && path.endsWith('/categories')) {
    return listPublicCategoriesHandler(event, deps);
  }
  if (method === 'GET' && path.endsWith('/facilities')) {
    return listPublicFacilitiesHandler(event, deps);
  }
  if (method === 'GET' && path.endsWith('/facilities/alternatives')) {
    return listAlternativeFacilitiesHandler(event, deps);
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
