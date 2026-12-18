import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { z } from 'zod';
import { DEFAULT_AWS_REGION } from '../config/env.js';
import { authorizeRequest } from '../middleware/auth.js';
import type { UserRole } from '../types.js';
import type { UserProfileRecord } from '../repositories/userRepo.js';
import { createCognitoService, type CognitoService } from '../services/cognitoAuth.js';
import { AppError, ValidationError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { fromError, ok } from '../utils/response.js';
import { verifyCognitoSyncTicket } from '../utils/syncTicket.js';
import { emailSchema, parseWithSchema } from '../validators/common.js';
import {
  confirmEmailHandler,
  forgotPasswordHandler,
  loginHandler,
  logoutHandler,
  refreshHandler,
  registerHandler,
  resetPasswordHandler,
} from './account.js';

const syncGroupSchema = z
  .object({
    email: emailSchema,
    action: z.enum(['ADD', 'REMOVE']),
    syncTicket: z.string().min(10, 'Valid authorization ticket is required'),
  })
  .strict();

export interface CognitoAdminDeps {
  cognito?: CognitoService;
  lambdaClient?: Pick<LambdaClient, 'send'>;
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

async function createProfileViaAccountLambda(
  input: {
    cognitoSub: string;
    fullName: string;
    email: string;
    phone?: string;
    role: UserRole;
    isActive: boolean;
  },
  deps: CognitoAdminDeps
): Promise<UserProfileRecord> {
  const functionName = process.env.ACCOUNT_FUNCTION_NAME?.trim();
  if (!functionName) {
    throw new AppError('ACCOUNT_FUNCTION_NAME is not configured', 500, 'CONFIG_ERROR');
  }

  const client =
    deps.lambdaClient ??
    new LambdaClient({ region: process.env.AWS_REGION ?? DEFAULT_AWS_REGION });

  const invokeRes = await client.send(
    new InvokeCommand({
      FunctionName: functionName,
      InvocationType: 'RequestResponse',
      Payload: Buffer.from(
        JSON.stringify({
          internalAction: 'CREATE_USER_PROFILE',
          ...input,
        })
      ),
    })
  );

  const rawPayload = invokeRes.Payload
    ? Buffer.from(invokeRes.Payload).toString('utf8')
    : '{}';
  const parsed = JSON.parse(rawPayload) as {
    statusCode?: number;
    body?: string;
  };
  const bodyObj = parsed.body ? (JSON.parse(parsed.body) as { data?: UserProfileRecord; message?: string; error?: { code?: string } }) : {};

  if ((parsed.statusCode ?? 500) >= 400 || !bodyObj.data) {
    throw new AppError(
      bodyObj.message ?? 'Failed to persist user profile',
      parsed.statusCode ?? 500,
      bodyObj.error?.code ?? 'PROFILE_CREATE_FAILED'
    );
  }

  return bodyObj.data;
}

/**
 * Dedicated non-VPC Lambda handler for all Cognito User Pool operations:
 * - Public account auth endpoints (register, confirm, login, refresh, forgot/reset password, logout)
 * - Admin-only HMAC-verified OFFICER group sync
 * Runs outside the isolated DB VPC so it reaches cognito-idp over HTTPS with 0 NAT Gateways.
 */
export async function handler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer | APIGatewayProxyEventV2,
  deps: CognitoAdminDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  const method = event.requestContext?.http?.method?.toUpperCase();
  const path = event.rawPath ?? '';

  if (method === 'POST' && path.endsWith('/api/account/register')) {
    return registerHandler(event as APIGatewayProxyEventV2, {
      cognito: deps.cognito,
      createUserProfile: process.env.ACCOUNT_FUNCTION_NAME
        ? (input) => createProfileViaAccountLambda(input, deps)
        : undefined,
      recordAuthAuditLog: process.env.ACCOUNT_FUNCTION_NAME
        ? async () => undefined
        : undefined,
    });
  }
  if (method === 'POST' && path.endsWith('/api/account/confirm')) {
    return confirmEmailHandler(event as APIGatewayProxyEventV2, { cognito: deps.cognito });
  }
  if (method === 'POST' && path.endsWith('/api/account/login')) {
    return loginHandler(event as APIGatewayProxyEventV2, { cognito: deps.cognito });
  }
  if (method === 'POST' && path.endsWith('/api/account/refresh')) {
    return refreshHandler(event as APIGatewayProxyEventV2, { cognito: deps.cognito });
  }
  if (method === 'POST' && path.endsWith('/api/account/forgot-password')) {
    return forgotPasswordHandler(event as APIGatewayProxyEventV2, { cognito: deps.cognito });
  }
  if (method === 'POST' && path.endsWith('/api/account/reset-password')) {
    return resetPasswordHandler(event as APIGatewayProxyEventV2, { cognito: deps.cognito });
  }
  if (method === 'POST' && path.endsWith('/api/account/logout')) {
    return logoutHandler(event as APIGatewayProxyEventV2, { cognito: deps.cognito });
  }

  try {
    const admin = authorizeRequest(event as APIGatewayProxyEventV2WithJWTAuthorizer, ['ADMIN']);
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
