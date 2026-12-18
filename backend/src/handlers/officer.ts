import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { z } from 'zod';
import {
  requireActiveUser,
  type AuthorizedUserContext,
} from '../middleware/auth.js';
import {
  createFacility,
  getOfficerFacilityById,
  listOfficerFacilities,
} from '../repositories/facilityRepo.js';
import {
  createService,
  deactivateService,
  getOperatingHoursForOfficer,
  listFacilityServicesForOfficer,
  updateService,
  upsertOperatingHours,
} from '../repositories/serviceRepo.js';
import {
  callNextToken,
  closeQueue,
  completeTokenService,
  createWalkInToken,
  getTodayQueueDashboard,
  listQueueTokens,
  markTokenArrived,
  markTokenNoShow,
  openTodayQueue,
  pauseQueue,
  resumeQueue,
  setQueueDelay,
  startTokenService,
} from '../repositories/queueRepo.js';
import {
  getOfficerArrivalOverview,
  getOfficerQueueEta,
} from '../repositories/etaRepo.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { created, fromError, ok } from '../utils/response.js';
import { parseWithSchema, uuidSchema } from '../validators/common.js';
import { createFacilitySchema } from '../validators/facility.js';
import {
  createServiceSchema,
  putOperatingHoursSchema,
  updateServiceSchema,
} from '../validators/service.js';

export interface OfficerHandlerDeps {
  requireOfficer?: (
    event: APIGatewayProxyEventV2WithJWTAuthorizer
  ) => Promise<AuthorizedUserContext>;
  createFacility?: typeof createFacility;
  listOfficerFacilities?: typeof listOfficerFacilities;
  getOfficerFacilityById?: typeof getOfficerFacilityById;
  createService?: typeof createService;
  listFacilityServicesForOfficer?: typeof listFacilityServicesForOfficer;
  updateService?: typeof updateService;
  deactivateService?: typeof deactivateService;
  upsertOperatingHours?: typeof upsertOperatingHours;
  getOperatingHoursForOfficer?: typeof getOperatingHoursForOfficer;
  openTodayQueue?: typeof openTodayQueue;
  getTodayQueueDashboard?: typeof getTodayQueueDashboard;
  pauseQueue?: typeof pauseQueue;
  resumeQueue?: typeof resumeQueue;
  closeQueue?: typeof closeQueue;
  callNextToken?: typeof callNextToken;
  listQueueTokens?: typeof listQueueTokens;
  markTokenArrived?: typeof markTokenArrived;
  startTokenService?: typeof startTokenService;
  completeTokenService?: typeof completeTokenService;
  markTokenNoShow?: typeof markTokenNoShow;
  setQueueDelay?: typeof setQueueDelay;
  createWalkInToken?: typeof createWalkInToken;
  getOfficerQueueEta?: typeof getOfficerQueueEta;
  getOfficerArrivalOverview?: typeof getOfficerArrivalOverview;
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

async function resolveOfficerContext(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps
): Promise<AuthorizedUserContext> {
  const resolver =
    deps.requireOfficer ??
    ((ev: APIGatewayProxyEventV2WithJWTAuthorizer) => requireActiveUser(ev, ['OFFICER']));
  return resolver(event);
}

export async function createFacilityHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const input = parseWithSchema(createFacilitySchema, parseJsonBody(event.body));
    const createFn = deps.createFacility ?? createFacility;

    const facility = await createFn({ ...input, createdBy: dbUser.id });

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
    const { dbUser } = await resolveOfficerContext(event, deps);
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
    const { dbUser } = await resolveOfficerContext(event, deps);
    const facilityId = parseWithSchema(uuidSchema, event.pathParameters?.id);
    const getFn = deps.getOfficerFacilityById ?? getOfficerFacilityById;
    const facility = await getFn(facilityId, dbUser.id);
    return ok(facility, 'Facility fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function createServiceHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const facilityId = parseWithSchema(uuidSchema, event.pathParameters?.facilityId);
    const input = parseWithSchema(createServiceSchema, parseJsonBody(event.body));
    const createFn = deps.createService ?? createService;
    const service = await createFn(facilityId, dbUser.id, input);
    return created(service, 'Service created successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function listOfficerServicesHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const facilityId = parseWithSchema(uuidSchema, event.pathParameters?.facilityId);
    const listFn = deps.listFacilityServicesForOfficer ?? listFacilityServicesForOfficer;
    const services = await listFn(facilityId, dbUser.id);
    return ok({ services }, 'Services fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function updateServiceHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const serviceId = parseWithSchema(uuidSchema, event.pathParameters?.serviceId);
    const input = parseWithSchema(updateServiceSchema, parseJsonBody(event.body));
    const updateFn = deps.updateService ?? updateService;
    const updated = await updateFn(serviceId, dbUser.id, input);
    return ok(updated, 'Service updated successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function deactivateServiceHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const serviceId = parseWithSchema(uuidSchema, event.pathParameters?.serviceId);
    const deactivateFn = deps.deactivateService ?? deactivateService;
    const updated = await deactivateFn(serviceId, dbUser.id);
    return ok(updated, 'Service deactivated successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function putOperatingHoursHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const facilityId = parseWithSchema(uuidSchema, event.pathParameters?.facilityId);
    const { hours } = parseWithSchema(putOperatingHoursSchema, parseJsonBody(event.body));
    const upsertFn = deps.upsertOperatingHours ?? upsertOperatingHours;
    const saved = await upsertFn(facilityId, dbUser.id, hours);
    return ok({ operatingHours: saved }, 'Operating hours updated successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function getOperatingHoursHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const facilityId = parseWithSchema(uuidSchema, event.pathParameters?.facilityId);
    const getFn = deps.getOperatingHoursForOfficer ?? getOperatingHoursForOfficer;
    const operatingHours = await getFn(facilityId, dbUser.id);
    return ok({ operatingHours }, 'Operating hours fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function openTodayQueueHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const serviceId = parseWithSchema(uuidSchema, event.pathParameters?.serviceId);
    const fn = deps.openTodayQueue ?? openTodayQueue;
    const queue = await fn(serviceId, dbUser.id);
    return ok(queue, "Today's queue is open");
  } catch (error) {
    return fromError(error);
  }
}

export async function getTodayQueueHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const serviceId = parseWithSchema(uuidSchema, event.pathParameters?.serviceId);
    const fn = deps.getTodayQueueDashboard ?? getTodayQueueDashboard;
    const dashboard = await fn(serviceId, dbUser.id);
    return ok(dashboard, "Today's queue dashboard fetched successfully");
  } catch (error) {
    return fromError(error);
  }
}

export async function pauseQueueHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const queueId = parseWithSchema(uuidSchema, event.pathParameters?.queueId);
    const fn = deps.pauseQueue ?? pauseQueue;
    const queue = await fn(queueId, dbUser.id);
    return ok(queue, 'Queue paused successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function resumeQueueHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const queueId = parseWithSchema(uuidSchema, event.pathParameters?.queueId);
    const fn = deps.resumeQueue ?? resumeQueue;
    const queue = await fn(queueId, dbUser.id);
    return ok(queue, 'Queue resumed successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function closeQueueHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const queueId = parseWithSchema(uuidSchema, event.pathParameters?.queueId);
    const fn = deps.closeQueue ?? closeQueue;
    const queue = await fn(queueId, dbUser.id);
    return ok(queue, 'Queue closed successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function callNextTokenHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const queueId = parseWithSchema(uuidSchema, event.pathParameters?.queueId);
    const fn = deps.callNextToken ?? callNextToken;
    const result = await fn(queueId, dbUser.id);
    return ok(
      result,
      result.calledToken ? 'Next token called' : 'No waiting tokens in queue'
    );
  } catch (error) {
    return fromError(error);
  }
}

export async function listQueueTokensHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const queueId = parseWithSchema(uuidSchema, event.pathParameters?.queueId);
    const fn = deps.listQueueTokens ?? listQueueTokens;
    const tokens = await fn(queueId, dbUser.id);
    return ok({ tokens }, 'Queue tokens fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function arriveTokenHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const queueId = parseWithSchema(uuidSchema, event.pathParameters?.queueId);
    const tokenId = parseWithSchema(uuidSchema, event.pathParameters?.tokenId);
    const fn = deps.markTokenArrived ?? markTokenArrived;
    const token = await fn(queueId, tokenId, dbUser.id);
    return ok(token, 'Token marked as arrived');
  } catch (error) {
    return fromError(error);
  }
}

export async function startTokenHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const queueId = parseWithSchema(uuidSchema, event.pathParameters?.queueId);
    const tokenId = parseWithSchema(uuidSchema, event.pathParameters?.tokenId);
    const fn = deps.startTokenService ?? startTokenService;
    const token = await fn(queueId, tokenId, dbUser.id);
    return ok(token, 'Token service started');
  } catch (error) {
    return fromError(error);
  }
}

export async function completeTokenHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const queueId = parseWithSchema(uuidSchema, event.pathParameters?.queueId);
    const tokenId = parseWithSchema(uuidSchema, event.pathParameters?.tokenId);
    const fn = deps.completeTokenService ?? completeTokenService;
    const token = await fn(queueId, tokenId, dbUser.id);
    return ok(token, 'Token service completed');
  } catch (error) {
    return fromError(error);
  }
}

export async function noShowTokenHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const queueId = parseWithSchema(uuidSchema, event.pathParameters?.queueId);
    const tokenId = parseWithSchema(uuidSchema, event.pathParameters?.tokenId);
    const fn = deps.markTokenNoShow ?? markTokenNoShow;
    const token = await fn(queueId, tokenId, dbUser.id);
    return ok(token, 'Token marked as no-show');
  } catch (error) {
    return fromError(error);
  }
}

const queueDelaySchema = z
  .object({
    delayMinutes: z.number().int().min(0).max(240),
  })
  .strict();

const walkInSchema = z
  .object({
    citizenName: z.string().trim().min(2).max(150).optional(),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9]{10,15}$/, 'Phone must be 10–15 digits')
      .optional(),
  })
  .strict()
  .optional();

export async function delayQueueHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const queueId = parseWithSchema(uuidSchema, event.pathParameters?.queueId);
    const { delayMinutes } = parseWithSchema(queueDelaySchema, parseJsonBody(event.body));
    const fn = deps.setQueueDelay ?? setQueueDelay;
    const queue = await fn(queueId, dbUser.id, delayMinutes);
    return ok(queue, 'Queue delay updated');
  } catch (error) {
    return fromError(error);
  }
}

export async function walkInTokenHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const queueId = parseWithSchema(uuidSchema, event.pathParameters?.queueId);
    const parsedBody =
      event.body && event.body.trim().length > 0 ? parseJsonBody(event.body) : undefined;
    const input = parseWithSchema(walkInSchema, parsedBody) ?? {};
    const fn = deps.createWalkInToken ?? createWalkInToken;
    const token = await fn(queueId, dbUser.id, input);
    return created(token, 'Walk-in token issued successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function getOfficerQueueEtaHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const queueId = parseWithSchema(uuidSchema, event.pathParameters?.queueId);
    const fn = deps.getOfficerQueueEta ?? getOfficerQueueEta;
    const eta = await fn(queueId, dbUser.id);
    return ok(eta, 'Queue ETA calculated successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function getOfficerArrivalOverviewHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: OfficerHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveOfficerContext(event, deps);
    const queueId = parseWithSchema(uuidSchema, event.pathParameters?.queueId);
    const fn = deps.getOfficerArrivalOverview ?? getOfficerArrivalOverview;
    const overview = await fn(queueId, dbUser.id);
    return ok(overview, 'Arrival overview fetched successfully');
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
  if (method === 'POST' && /\/facilities\/[^/]+\/services$/.test(path)) {
    return createServiceHandler(event, deps);
  }
  if (method === 'GET' && /\/facilities\/[^/]+\/services$/.test(path)) {
    return listOfficerServicesHandler(event, deps);
  }
  if (method === 'PATCH' && /\/services\/[^/]+$/.test(path)) {
    return updateServiceHandler(event, deps);
  }
  if (method === 'DELETE' && /\/services\/[^/]+$/.test(path)) {
    return deactivateServiceHandler(event, deps);
  }
  if (method === 'PUT' && /\/facilities\/[^/]+\/operating-hours$/.test(path)) {
    return putOperatingHoursHandler(event, deps);
  }
  if (method === 'GET' && /\/facilities\/[^/]+\/operating-hours$/.test(path)) {
    return getOperatingHoursHandler(event, deps);
  }
  if (method === 'POST' && /\/services\/[^/]+\/queue\/open$/.test(path)) {
    return openTodayQueueHandler(event, deps);
  }
  if (method === 'GET' && /\/services\/[^/]+\/queue\/today$/.test(path)) {
    return getTodayQueueHandler(event, deps);
  }
  if (method === 'POST' && /\/queues\/[^/]+\/pause$/.test(path)) {
    return pauseQueueHandler(event, deps);
  }
  if (method === 'POST' && /\/queues\/[^/]+\/resume$/.test(path)) {
    return resumeQueueHandler(event, deps);
  }
  if (method === 'POST' && /\/queues\/[^/]+\/close$/.test(path)) {
    return closeQueueHandler(event, deps);
  }
  if (method === 'POST' && /\/queues\/[^/]+\/delay$/.test(path)) {
    return delayQueueHandler(event, deps);
  }
  if (method === 'POST' && /\/queues\/[^/]+\/walk-in$/.test(path)) {
    return walkInTokenHandler(event, deps);
  }
  if (method === 'POST' && /\/queues\/[^/]+\/call-next$/.test(path)) {
    return callNextTokenHandler(event, deps);
  }
  if (method === 'GET' && /\/queues\/[^/]+\/tokens$/.test(path)) {
    return listQueueTokensHandler(event, deps);
  }
  if (method === 'POST' && /\/queues\/[^/]+\/tokens\/[^/]+\/arrive$/.test(path)) {
    return arriveTokenHandler(event, deps);
  }
  if (method === 'POST' && /\/queues\/[^/]+\/tokens\/[^/]+\/start$/.test(path)) {
    return startTokenHandler(event, deps);
  }
  if (method === 'POST' && /\/queues\/[^/]+\/tokens\/[^/]+\/complete$/.test(path)) {
    return completeTokenHandler(event, deps);
  }
  if (method === 'POST' && /\/queues\/[^/]+\/tokens\/[^/]+\/no-show$/.test(path)) {
    return noShowTokenHandler(event, deps);
  }
  if (method === 'GET' && /\/queues\/[^/]+\/eta$/.test(path)) {
    return getOfficerQueueEtaHandler(event, deps);
  }
  if (method === 'GET' && /\/queues\/[^/]+\/arrival-overview$/.test(path)) {
    return getOfficerArrivalOverviewHandler(event, deps);
  }
  if (method === 'GET' && /\/facilities\/[^/]+$/.test(path)) {
    return getOfficerFacilityHandler(event, deps);
  }

  return fromError(new NotFoundError('Officer endpoint not found'));
}
