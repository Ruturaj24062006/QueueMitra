import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { z } from 'zod';
import {
  requireActiveUser,
  type AuthorizedUserContext,
} from '../middleware/auth.js';
import {
  createUserProfile,
  findUserByCognitoSub,
  recordAuthAuditLog,
  updateUserProfile,
  type UserProfileRecord,
} from '../repositories/userRepo.js';
import {
  getUnreadNotificationCount,
  listUserNotifications,
  markAllNotificationsAsRead,
  markNotificationAsRead,
} from '../repositories/notificationRepo.js';
import { createCognitoService, type CognitoService } from '../services/cognitoAuth.js';
import { NotFoundError, UnauthorizedError, ValidationError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { created, fromError, ok } from '../utils/response.js';
import {
  confirmEmailSchema,
  loginSchema,
  registerSchema,
  updateProfileSchema,
} from '../validators/account.js';
import { paginationSchema, parseWithSchema, uuidSchema } from '../validators/common.js';

export interface AccountHandlerDeps {
  cognito?: CognitoService;
  findUserByCognitoSub?: typeof findUserByCognitoSub;
  createUserProfile?: typeof createUserProfile;
  updateUserProfile?: typeof updateUserProfile;
  recordAuthAuditLog?: typeof recordAuthAuditLog;
  requireActiveUser?: (
    event: APIGatewayProxyEventV2WithJWTAuthorizer
  ) => Promise<AuthorizedUserContext>;
  listUserNotifications?: typeof listUserNotifications;
  getUnreadNotificationCount?: typeof getUnreadNotificationCount;
  markNotificationAsRead?: typeof markNotificationAsRead;
  markAllNotificationsAsRead?: typeof markAllNotificationsAsRead;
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

function extractBearerToken(headers: Record<string, string | undefined>): string | null {
  const authHeader = headers.authorization ?? headers.Authorization;
  if (!authHeader) return null;

  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match ? match[1] : null;
}

export async function registerHandler(
  event: APIGatewayProxyEventV2,
  deps: AccountHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const input = parseWithSchema(registerSchema, parseJsonBody(event.body));
    const cognito = deps.cognito ?? createCognitoService();
    const createProfile = deps.createUserProfile ?? createUserProfile;
    const writeAudit = deps.recordAuthAuditLog ?? recordAuthAuditLog;

    const signUpResult = await cognito.signUp({
      email: input.email,
      password: input.password,
      fullName: input.fullName,
      phone: input.phone,
    });

    const isOfficerRequest = input.accountType === 'OFFICER';

    // Citizens receive CITIZEN group & active profile.
    // Officer registrations stay pending (is_active = false) and do NOT get Cognito OFFICER group yet.
    if (!isOfficerRequest) {
      await cognito.addUserToCitizenGroup(input.email);
    }

    const profile = await createProfile({
      cognitoSub: signUpResult.userSub,
      fullName: input.fullName,
      email: input.email,
      phone: input.phone,
      role: isOfficerRequest ? 'OFFICER' : 'CITIZEN',
      isActive: !isOfficerRequest,
    });

    await writeAudit({
      actorUserId: profile.id,
      action: isOfficerRequest ? 'OFFICER_REGISTRATION_REQUESTED' : 'CITIZEN_REGISTERED',
      entityId: profile.id,
      metadata: { role: profile.role, isActive: profile.isActive },
    });

    logger.info('User registration processed', {
      userId: profile.id,
      role: profile.role,
      isActive: profile.isActive,
    });

    return created(
      {
        userId: profile.id,
        cognitoSub: profile.cognitoSub,
        role: profile.role,
        isActive: profile.isActive,
        requiresEmailVerification: !signUpResult.userConfirmed,
        pendingAdminApproval: isOfficerRequest,
      },
      isOfficerRequest
        ? 'Officer registration request submitted. Email verification and admin approval are required.'
        : 'Registration successful. Please verify your email address.'
    );
  } catch (error) {
    return fromError(error);
  }
}

export async function confirmEmailHandler(
  event: APIGatewayProxyEventV2,
  deps: AccountHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const input = parseWithSchema(confirmEmailSchema, parseJsonBody(event.body));
    const cognito = deps.cognito ?? createCognitoService();

    await cognito.confirmSignUp(input.email, input.code);
    return ok({ verified: true }, 'Email verified successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function loginHandler(
  event: APIGatewayProxyEventV2,
  deps: AccountHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const input = parseWithSchema(loginSchema, parseJsonBody(event.body));
    const cognito = deps.cognito ?? createCognitoService();

    const tokens = await cognito.login(input.email, input.password);
    logger.info('User login succeeded', { requestId: event.requestContext?.requestId });

    return ok(tokens, 'Login successful');
  } catch (error) {
    return fromError(error);
  }
}

export async function refreshHandler(
  event: APIGatewayProxyEventV2,
  deps: AccountHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const body = parseJsonBody(event.body) as { refreshToken?: unknown };
    if (typeof body?.refreshToken !== 'string' || body.refreshToken.trim().length < 10) {
      throw new ValidationError('Valid refreshToken is required');
    }

    const cognito = deps.cognito ?? createCognitoService();
    if (!cognito.refreshTokens) {
      throw new UnauthorizedError('Token refresh is not supported in this environment');
    }

    const tokens = await cognito.refreshTokens(body.refreshToken.trim());
    return ok(tokens, 'Session refreshed successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function logoutHandler(
  event: APIGatewayProxyEventV2,
  deps: AccountHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const accessToken = extractBearerToken(event.headers ?? {});
    if (!accessToken) {
      throw new UnauthorizedError('Bearer access token is required for logout');
    }

    const cognito = deps.cognito ?? createCognitoService();
    await cognito.logout(accessToken);

    return ok({ loggedOut: true }, 'Logged out successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function getMeHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AccountHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const resolveUser =
      deps.requireActiveUser ??
      ((ev: APIGatewayProxyEventV2WithJWTAuthorizer) =>
        requireActiveUser(ev, undefined, { findUser: deps.findUserByCognitoSub }));

    const { dbUser } = await resolveUser(event);
    return ok(formatProfileResponse(dbUser), 'User profile fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function updateMeHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AccountHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const resolveUser =
      deps.requireActiveUser ??
      ((ev: APIGatewayProxyEventV2WithJWTAuthorizer) =>
        requireActiveUser(ev, undefined, { findUser: deps.findUserByCognitoSub }));

    const { dbUser } = await resolveUser(event);
    const input = parseWithSchema(updateProfileSchema, parseJsonBody(event.body));
    const updateProfile = deps.updateUserProfile ?? updateUserProfile;

    const updated = await updateProfile(dbUser.cognitoSub, {
      fullName: input.fullName,
      phone: input.phone,
    });

    if (!updated) {
      throw new NotFoundError('User profile not found');
    }

    return ok(formatProfileResponse(updated), 'User profile updated successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function listNotificationsHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AccountHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const resolveUser =
      deps.requireActiveUser ??
      ((ev: APIGatewayProxyEventV2WithJWTAuthorizer) =>
        requireActiveUser(ev, undefined, { findUser: deps.findUserByCognitoSub }));
    const { dbUser } = await resolveUser(event);

    const parsed = parseWithSchema(
      paginationSchema,
      event.queryStringParameters ?? {}
    );
    const listFn = deps.listUserNotifications ?? listUserNotifications;
    const result = await listFn(dbUser.id, {
      page: parsed.page ?? 1,
      limit: parsed.limit ?? 20,
    });

    return ok(result, 'Notifications fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function unreadCountHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AccountHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const resolveUser =
      deps.requireActiveUser ??
      ((ev: APIGatewayProxyEventV2WithJWTAuthorizer) =>
        requireActiveUser(ev, undefined, { findUser: deps.findUserByCognitoSub }));
    const { dbUser } = await resolveUser(event);

    const countFn = deps.getUnreadNotificationCount ?? getUnreadNotificationCount;
    const unreadCount = await countFn(dbUser.id);

    return ok({ unreadCount }, 'Unread notification count fetched successfully');
  } catch (error) {
    return fromError(error);
  }
}

export async function markNotificationReadHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AccountHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const resolveUser =
      deps.requireActiveUser ??
      ((ev: APIGatewayProxyEventV2WithJWTAuthorizer) =>
        requireActiveUser(ev, undefined, { findUser: deps.findUserByCognitoSub }));
    const { dbUser } = await resolveUser(event);

    const notificationId = parseWithSchema(
      uuidSchema,
      event.pathParameters?.notificationId
    );
    const markFn = deps.markNotificationAsRead ?? markNotificationAsRead;
    const notification = await markFn(notificationId, dbUser.id);

    return ok(notification, 'Notification marked as read');
  } catch (error) {
    return fromError(error);
  }
}

export async function markAllNotificationsReadHandler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: AccountHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const resolveUser =
      deps.requireActiveUser ??
      ((ev: APIGatewayProxyEventV2WithJWTAuthorizer) =>
        requireActiveUser(ev, undefined, { findUser: deps.findUserByCognitoSub }));
    const { dbUser } = await resolveUser(event);

    const markAllFn = deps.markAllNotificationsAsRead ?? markAllNotificationsAsRead;
    const result = await markAllFn(dbUser.id);

    return ok(result, 'All notifications marked as read');
  } catch (error) {
    return fromError(error);
  }
}

const forgotPasswordSchema = z
  .object({
    email: z.string().trim().email('Valid email is required'),
  })
  .strict();

const resetPasswordSchema = z
  .object({
    email: z.string().trim().email('Valid email is required'),
    code: z.string().trim().min(4, 'Verification code is required').max(20),
    newPassword: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(128),
  })
  .strict();

export async function forgotPasswordHandler(
  event: APIGatewayProxyEventV2,
  deps: AccountHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { email } = parseWithSchema(forgotPasswordSchema, parseJsonBody(event.body));
    const cognito = deps.cognito ?? createCognitoService();
    if (!cognito.forgotPassword) {
      throw new ValidationError('Password reset is not configured');
    }
    await cognito.forgotPassword(email);
    return ok(
      { email: email.toLowerCase(), resetRequested: true },
      'If an account exists for this email, a password reset code has been sent.'
    );
  } catch (error) {
    return fromError(error);
  }
}

export async function resetPasswordHandler(
  event: APIGatewayProxyEventV2,
  deps: AccountHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const { email, code, newPassword } = parseWithSchema(
      resetPasswordSchema,
      parseJsonBody(event.body)
    );
    const cognito = deps.cognito ?? createCognitoService();
    if (!cognito.confirmForgotPassword) {
      throw new ValidationError('Password reset is not configured');
    }
    await cognito.confirmForgotPassword(email, code, newPassword);
    return ok(
      { email: email.toLowerCase(), passwordReset: true },
      'Password reset successfully. You can now sign in with your new password.'
    );
  } catch (error) {
    return fromError(error);
  }
}

function formatProfileResponse(user: UserProfileRecord) {
  return {
    id: user.id,
    cognitoSub: user.cognitoSub,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone,
    role: user.role,
    isActive: user.isActive,
  };
}

const internalCreateProfileSchema = z
  .object({
    internalAction: z.literal('CREATE_USER_PROFILE'),
    cognitoSub: z.string().min(1),
    fullName: z.string().min(2).max(150),
    email: z.string().email(),
    phone: z.string().min(10).max(20).optional(),
    role: z.enum(['CITIZEN', 'OFFICER']),
    isActive: z.boolean(),
  })
  .strict();

export async function handler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer | Record<string, unknown>,
  deps: AccountHandlerDeps = {}
): Promise<APIGatewayProxyStructuredResultV2> {
  if (
    typeof event === 'object' &&
    event !== null &&
    'internalAction' in event &&
    (event as { internalAction?: unknown }).internalAction === 'CREATE_USER_PROFILE'
  ) {
    try {
      const input = parseWithSchema(internalCreateProfileSchema, event);
      const createFn = deps.createUserProfile ?? createUserProfile;
      const writeAudit = deps.recordAuthAuditLog ?? recordAuthAuditLog;
      const profile = await createFn({
        cognitoSub: input.cognitoSub,
        fullName: input.fullName,
        email: input.email,
        phone: input.phone,
        role: input.role,
        isActive: input.isActive,
      });
      await writeAudit({
        actorUserId: profile.id,
        action: input.role === 'OFFICER' ? 'OFFICER_REGISTRATION_REQUESTED' : 'CITIZEN_REGISTERED',
        entityId: profile.id,
        metadata: { role: profile.role, isActive: profile.isActive },
      });
      return created(profile, 'User profile created');
    } catch (error) {
      return fromError(error);
    }
  }

  const httpEvent = event as APIGatewayProxyEventV2WithJWTAuthorizer;
  const method = httpEvent.requestContext?.http?.method?.toUpperCase();
  const path = httpEvent.rawPath ?? '';

  if (method === 'POST' && path.endsWith('/register')) {
    return registerHandler(httpEvent, deps);
  }
  if (method === 'POST' && path.endsWith('/confirm')) {
    return confirmEmailHandler(httpEvent, deps);
  }
  if (method === 'POST' && path.endsWith('/login')) {
    return loginHandler(httpEvent, deps);
  }
  if (method === 'POST' && path.endsWith('/refresh')) {
    return refreshHandler(httpEvent, deps);
  }
  if (method === 'POST' && path.endsWith('/forgot-password')) {
    return forgotPasswordHandler(httpEvent, deps);
  }
  if (method === 'POST' && path.endsWith('/reset-password')) {
    return resetPasswordHandler(httpEvent, deps);
  }
  if (method === 'POST' && path.endsWith('/logout')) {
    return logoutHandler(httpEvent, deps);
  }
  if (method === 'GET' && path.endsWith('/me')) {
    return getMeHandler(httpEvent, deps);
  }
  if (method === 'PATCH' && path.endsWith('/me')) {
    return updateMeHandler(httpEvent, deps);
  }
  if (method === 'GET' && path.endsWith('/notifications/unread-count')) {
    return unreadCountHandler(httpEvent, deps);
  }
  if (method === 'GET' && path.endsWith('/notifications')) {
    return listNotificationsHandler(httpEvent, deps);
  }
  if (method === 'PATCH' && path.endsWith('/notifications/read-all')) {
    return markAllNotificationsReadHandler(httpEvent, deps);
  }
  if (method === 'PATCH' && /\/notifications\/[^/]+\/read$/.test(path)) {
    return markNotificationReadHandler(httpEvent, deps);
  }

  return fromError(new NotFoundError('Account endpoint not found'));
}
