import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { z } from 'zod';
import { authorizeRequest } from '../middleware/auth.js';
import { createCognitoService, type CognitoService } from '../services/cognitoAuth.js';
import { ValidationError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { fromError, ok } from '../utils/response.js';
import { verifyCognitoSyncTicket } from '../utils/syncTicket.js';
import { emailSchema, parseWithSchema } from '../validators/common.js';

const syncGroupSchema = z
  .object({
    email: emailSchema,
    action: z.enum(['ADD', 'REMOVE']),
    syncTicket: z.string().min(10, 'Valid authorization ticket is required'),
  })
  .strict();

export interface CognitoAdminDeps {
  cognito?: Pick<CognitoService, 'addUserToGroup' | 'removeUserFromGroup'>;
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

/**
 * Dedicated non-VPC Lambda handler for Cognito User Pool group management.
 * Runs outside the isolated DB VPC so it can reach cognito-idp over HTTPS with 0 NAT Gateways.
 */
export async function handler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: CognitoAdminDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const admin = authorizeRequest(event, ['ADMIN']);
    const { email, action, syncTicket } = parseWithSchema(syncGroupSchema, parseJsonBody(event.body));
    const ticketClaims = await verifyCognitoSyncTicket(syncTicket, {
      adminSub: admin.userId,
      email,
      action,
    });
    const cognito = deps.cognito ?? createCognitoService();

    if (action === 'ADD') {
      await cognito.addUserToGroup(email, 'OFFICER');
    } else {
      await cognito.removeUserFromGroup(email, 'OFFICER');
    }

    logger.info('Cognito officer group synced by admin', {
      adminSub: admin.userId,
      verifiedAdminUserId: ticketClaims.adminUserId,
      officerId: ticketClaims.officerId,
      action,
    });

    return ok({ synced: true, action }, 'Cognito officer group updated successfully');
  } catch (error) {
    return fromError(error);
  }
}
