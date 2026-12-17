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
  approveOfficer,
  getAdminDashboardStats,
  listAuditLogsForAdmin,
  listOfficersForAdmin,
  listPlatformQueuesForAdmin,
  rejectOfficer,
  updateOfficerStatus,
} from '../repositories/adminRepo.js';
import {
  approveFacility,
  getFacilityByIdForAdmin,
  listFacilitiesForAdmin,
  rejectFacility,
} from '../repositories/facilityRepo.js';
import { createCognitoService, type CognitoService } from '../services/cognitoAuth.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { fromError, ok } from '../utils/response.js';
import { signCognitoSyncTicket } from '../utils/syncTicket.js';
import { paginationSchema, parseWithSchema, uuidSchema } from '../validators/common.js';
import {
  adminFacilityStatusFilterSchema,
  rejectFacilitySchema,
} from '../validators/facility.js';

export interface AdminHandlerDeps {
  requireAdmin?: (
    event: APIGatewayProxyEventV2WithJWTAuthorizer
  ) => Promise<AuthorizedUserContext>;
  cognito?: CognitoService;
  listFacilitiesForAdmin?: typeof listFacilitiesForAdmin;
  getFacilityByIdForAdmin?: typeof getFacilityByIdForAdmin;
  approveFacility?: typeof approveFacility;
  rejectFacility?: typeof rejectFacility;
  getAdminDashboardStats?: typeof getAdminDashboardStats;
  listOfficersForAdmin?: typeof listOfficersForAdmin;
  approveOfficer?: typeof approveOfficer;
  rejectOfficer?: typeof rejectOfficer;
  updateOfficerStatus?: typeof updateOfficerStatus;
  listPlatformQueuesForAdmin?: typeof listPlatformQueuesForAdmin;
  listAuditLogsForAdmin?: typeof listAuditLogsForAdmin;
}

const officerStatusFilterSchema = z.enum(['PENDING', 'ACTIVE']).optional();

const updateOfficerStatusSchema = z
  .object({
    isActive: z.boolean(),
  })
  .strict();

const auditLogQuerySchema = paginationSchema.extend({
  action: z.string().trim().max(100).optional(),
  actorUserId: uuidSchema.optional(),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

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

async function resolveAdmin(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AdminHandlerDeps
): Promise<AuthorizedUserContext> {
  const fn =
    deps.requireAdmin ??
    ((ev: APIGatewayProxyEventV2WithJWTAuthorizer) => requireActiveUser(ev, ['ADMIN']));
  return fn(event);
}

export async function getAdminDashboardHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AdminHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    await resolveAdmin(event, deps);
    const getStats = deps.getAdminDashboardStats ?? getAdminDashboardStats;
    const stats = await getStats();
    return ok(stats, 'Admin dashboard stats fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function listAdminOfficersHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AdminHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    await resolveAdmin(event, deps);
    const status = parseWithSchema(
      officerStatusFilterSchema,
      event.queryStringParameters?.status
    );
    const listFn = deps.listOfficersForAdmin ?? listOfficersForAdmin;
    const officers = await listFn(status);
    return ok({ officers }, 'Officers fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function approveOfficerHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AdminHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { authUser, dbUser } = await resolveAdmin(event, deps);
    const officerId = parseWithSchema(uuidSchema, event.pathParameters?.officerId);
    const skipInVpcCognito = !deps.cognito && process.env.SKIP_IN_VPC_COGNITO === 'true';
    const cognito = skipInVpcCognito ? undefined : (deps.cognito ?? createCognitoService());
    const approveFn = deps.approveOfficer ?? approveOfficer;
    const officer = await approveFn(officerId, dbUser.id, cognito);
    const cognitoSyncTicket = await signCognitoSyncTicket({
      adminUserId: dbUser.id,
      adminSub: authUser.userId,
      officerId,
      email: officer.email,
      action: 'ADD',
    });

    logger.info('Officer approved by admin', { officerId, adminUserId: dbUser.id });
    return ok({ ...officer, cognitoSyncTicket }, 'Officer approved successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function rejectOfficerHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AdminHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveAdmin(event, deps);
    const officerId = parseWithSchema(uuidSchema, event.pathParameters?.officerId);
    const { reason } = parseWithSchema(rejectFacilitySchema, parseJsonBody(event.body));
    const rejectFn = deps.rejectOfficer ?? rejectOfficer;
    const result = await rejectFn(officerId, dbUser.id, reason);

    logger.info('Officer rejected by admin', { officerId, adminUserId: dbUser.id });
    return ok(result, 'Officer registration rejected');
  } catch (error) {
    return fromError(error);
  }
}

export async function updateOfficerStatusHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AdminHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { authUser, dbUser } = await resolveAdmin(event, deps);
    const officerId = parseWithSchema(uuidSchema, event.pathParameters?.officerId);
    const { isActive } = parseWithSchema(updateOfficerStatusSchema, parseJsonBody(event.body));
    const skipInVpcCognito = !deps.cognito && process.env.SKIP_IN_VPC_COGNITO === 'true';
    const cognito = skipInVpcCognito ? undefined : (deps.cognito ?? createCognitoService());
    const updateFn = deps.updateOfficerStatus ?? updateOfficerStatus;
    const result = await updateFn(officerId, dbUser.id, isActive, cognito);
    const targetEmail =
      'email' in result && typeof result.email === 'string' ? result.email : undefined;
    const cognitoSyncTicket = targetEmail
      ? await signCognitoSyncTicket({
          adminUserId: dbUser.id,
          adminSub: authUser.userId,
          officerId,
          email: targetEmail,
          action: isActive ? 'ADD' : 'REMOVE',
        })
      : undefined;

    logger.info('Officer status updated by admin', {
      officerId,
      adminUserId: dbUser.id,
      isActive,
    });
    return ok(
      { ...result, ...(cognitoSyncTicket ? { cognitoSyncTicket } : {}) },
      'Officer status updated successfully'
    );
  } catch (error) {
    return fromError(error);
  }
}

export async function listAdminQueuesHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AdminHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    await resolveAdmin(event, deps);
    const listFn = deps.listPlatformQueuesForAdmin ?? listPlatformQueuesForAdmin;
    const queues = await listFn();
    return ok({ queues }, 'Platform queues fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function listAdminAuditLogsHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AdminHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    await resolveAdmin(event, deps);
    const filters = parseWithSchema(
      auditLogQuerySchema,
      event.queryStringParameters ?? {}
    );
    const listFn = deps.listAuditLogsForAdmin ?? listAuditLogsForAdmin;
    const result = await listFn({
      ...filters,
      page: filters.page ?? 1,
      limit: filters.limit ?? 20,
    });
    return ok(result, 'Audit logs fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function listAdminFacilitiesHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AdminHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    await resolveAdmin(event, deps);
    const status = parseWithSchema(
      adminFacilityStatusFilterSchema,
      event.queryStringParameters?.status
    );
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
    await resolveAdmin(event, deps);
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
    const { dbUser } = await resolveAdmin(event, deps);
    const facilityId = parseWithSchema(uuidSchema, event.pathParameters?.id);
    const approveFn = deps.approveFacility ?? approveFacility;
    const facility = await approveFn(facilityId, dbUser.id);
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
    const { dbUser } = await resolveAdmin(event, deps);
    const facilityId = parseWithSchema(uuidSchema, event.pathParameters?.id);
    const { reason } = parseWithSchema(rejectFacilitySchema, parseJsonBody(event.body));
    const rejectFn = deps.rejectFacility ?? rejectFacility;
    const facility = await rejectFn(facilityId, dbUser.id, reason);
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

  if (method === 'GET' && path.endsWith('/dashboard')) {
    return getAdminDashboardHandler(event, deps);
  }
  if (method === 'GET' && path.endsWith('/officers')) {
    return listAdminOfficersHandler(event, deps);
  }
  if (method === 'POST' && /\/officers\/[^/]+\/approve$/.test(path)) {
    return approveOfficerHandler(event, deps);
  }
  if (method === 'POST' && /\/officers\/[^/]+\/reject$/.test(path)) {
    return rejectOfficerHandler(event, deps);
  }
  if (method === 'PATCH' && /\/officers\/[^/]+\/status$/.test(path)) {
    return updateOfficerStatusHandler(event, deps);
  }
  if (method === 'GET' && path.endsWith('/queues')) {
    return listAdminQueuesHandler(event, deps);
  }
  if (method === 'GET' && path.endsWith('/audit-logs')) {
    return listAdminAuditLogsHandler(event, deps);
  }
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
