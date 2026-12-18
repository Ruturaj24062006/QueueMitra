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
  bookTokenInQueue,
  cancelCitizenToken,
  getCitizenTokenById,
  listCitizenTokens,
  rejoinNoShowToken,
} from '../repositories/tokenRepo.js';
import {
  getCitizenArrivalRecommendation,
  getCitizenTokenEta,
} from '../repositories/etaRepo.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { created, fromError, ok } from '../utils/response.js';
import { parseWithSchema, uuidSchema } from '../validators/common.js';

export interface CitizenHandlerDeps {
  requireCitizen?: (
    event: APIGatewayProxyEventV2WithJWTAuthorizer
  ) => Promise<AuthorizedUserContext>;
  bookTokenInQueue?: typeof bookTokenInQueue;
  listCitizenTokens?: typeof listCitizenTokens;
  getCitizenTokenById?: typeof getCitizenTokenById;
  cancelCitizenToken?: typeof cancelCitizenToken;
  rejoinNoShowToken?: typeof rejoinNoShowToken;
  getCitizenTokenEta?: typeof getCitizenTokenEta;
  getCitizenArrivalRecommendation?: typeof getCitizenArrivalRecommendation;
}

const bookTokenBodySchema = z
  .object({
    serviceId: uuidSchema.optional(),
  })
  .strict()
  .optional();

function parseOptionalJsonBody(rawBody: string | undefined): unknown {
  if (!rawBody || rawBody.trim() === '') {
    return undefined;
  }
  try {
    return JSON.parse(rawBody);
  } catch {
    throw new ValidationError('Request body must be valid JSON');
  }
}

async function resolveCitizenContext(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: CitizenHandlerDeps
): Promise<AuthorizedUserContext> {
  const resolver =
    deps.requireCitizen ??
    ((ev: APIGatewayProxyEventV2WithJWTAuthorizer) => requireActiveUser(ev, ['CITIZEN']));
  return resolver(event);
}

export async function bookTokenHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: CitizenHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveCitizenContext(event, deps);
    const queueId = parseWithSchema(uuidSchema, event.pathParameters?.queueId);
    const body = parseWithSchema(bookTokenBodySchema, parseOptionalJsonBody(event.body));
    const bookFn = deps.bookTokenInQueue ?? bookTokenInQueue;

    const token = await bookFn(queueId, dbUser.id, body?.serviceId);
    logger.info('Citizen token booked', {
      tokenId: token.id,
      queueId,
      citizenUserId: dbUser.id,
      tokenNumber: token.tokenNumber,
    });

    return created(token, 'Token booked successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function listCitizenTokensHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: CitizenHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveCitizenContext(event, deps);
    const listFn = deps.listCitizenTokens ?? listCitizenTokens;
    const tokens = await listFn(dbUser.id);
    return ok({ tokens }, 'Citizen tokens fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function getCitizenTokenHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: CitizenHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveCitizenContext(event, deps);
    const tokenId = parseWithSchema(uuidSchema, event.pathParameters?.tokenId);
    const getFn = deps.getCitizenTokenById ?? getCitizenTokenById;
    const token = await getFn(tokenId, dbUser.id);
    return ok(token, 'Token details fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function cancelCitizenTokenHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: CitizenHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveCitizenContext(event, deps);
    const tokenId = parseWithSchema(uuidSchema, event.pathParameters?.tokenId);
    const cancelFn = deps.cancelCitizenToken ?? cancelCitizenToken;
    const token = await cancelFn(tokenId, dbUser.id);
    return ok(token, 'Token cancelled successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function rejoinCitizenTokenHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: CitizenHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveCitizenContext(event, deps);
    const tokenId = parseWithSchema(uuidSchema, event.pathParameters?.tokenId);
    const rejoinFn = deps.rejoinNoShowToken ?? rejoinNoShowToken;
    const token = await rejoinFn(tokenId, dbUser.id);
    return ok(token, 'Token rejoined queue successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function getCitizenTokenEtaHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: CitizenHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveCitizenContext(event, deps);
    const tokenId = parseWithSchema(uuidSchema, event.pathParameters?.tokenId);
    const etaFn = deps.getCitizenTokenEta ?? getCitizenTokenEta;
    const eta = await etaFn(tokenId, dbUser.id);
    return ok(eta, 'Token ETA calculated successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function getCitizenArrivalRecommendationHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: CitizenHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { dbUser } = await resolveCitizenContext(event, deps);
    const tokenId = parseWithSchema(uuidSchema, event.pathParameters?.tokenId);
    const fn = deps.getCitizenArrivalRecommendation ?? getCitizenArrivalRecommendation;
    const recommendation = await fn(tokenId, dbUser.id);
    return ok(recommendation, 'Arrival recommendation generated successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function handler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: CitizenHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  const method = event.requestContext?.http?.method?.toUpperCase();
  const path = event.rawPath ?? '';

  if (method === 'POST' && /\/queues\/[^/]+\/tokens$/.test(path)) {
    return bookTokenHandler(event, deps);
  }
  if (method === 'GET' && path.endsWith('/tokens')) {
    return listCitizenTokensHandler(event, deps);
  }
  if (method === 'POST' && /\/tokens\/[^/]+\/cancel$/.test(path)) {
    return cancelCitizenTokenHandler(event, deps);
  }
  if (method === 'POST' && /\/tokens\/[^/]+\/rejoin$/.test(path)) {
    return rejoinCitizenTokenHandler(event, deps);
  }
  if (method === 'GET' && /\/tokens\/[^/]+\/eta$/.test(path)) {
    return getCitizenTokenEtaHandler(event, deps);
  }
  if (method === 'GET' && /\/tokens\/[^/]+\/arrival-recommendation$/.test(path)) {
    return getCitizenArrivalRecommendationHandler(event, deps);
  }
  if (method === 'GET' && /\/tokens\/[^/]+$/.test(path)) {
    return getCitizenTokenHandler(event, deps);
  }

  return fromError(new NotFoundError('Citizen endpoint not found'));
}
