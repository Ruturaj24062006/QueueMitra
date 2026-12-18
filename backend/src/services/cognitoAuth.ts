import {
  AdminAddUserToGroupCommand,
  AdminRemoveUserFromGroupCommand,
  CognitoIdentityProviderClient,
  ConfirmForgotPasswordCommand,
  ConfirmSignUpCommand,
  ForgotPasswordCommand,
  GlobalSignOutCommand,
  InitiateAuthCommand,
  SignUpCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { getEnv } from '../config/env.js';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  UnauthorizedError,
  ValidationError,
} from '../utils/errors.js';

export interface CognitoSignUpInput {
  email: string;
  password: string;
  fullName: string;
  phone?: string;
}

export interface CognitoSignUpResult {
  userSub: string;
  userConfirmed: boolean;
}

export interface CognitoLoginResult {
  accessToken: string;
  idToken: string;
  refreshToken?: string;
  expiresIn: number;
  tokenType: string;
}

export interface CognitoService {
  signUp(input: CognitoSignUpInput): Promise<CognitoSignUpResult>;
  addUserToCitizenGroup(username: string): Promise<void>;
  addUserToGroup(username: string, groupName: 'ADMIN' | 'OFFICER' | 'CITIZEN'): Promise<void>;
  removeUserFromGroup(username: string, groupName: 'ADMIN' | 'OFFICER' | 'CITIZEN'): Promise<void>;
  confirmSignUp(email: string, code: string): Promise<void>;
  login(email: string, password: string): Promise<CognitoLoginResult>;
  refreshTokens?(refreshToken: string): Promise<CognitoLoginResult>;
  forgotPassword?(email: string): Promise<void>;
  confirmForgotPassword?(email: string, code: string, newPassword: string): Promise<void>;
  logout(accessToken: string): Promise<void>;
}

function normalizeE164IndianPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) {
    return `+91${digits}`;
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+${digits}`;
  }
  return phone.startsWith('+') ? phone : `+${digits}`;
}

function mapCognitoError(error: unknown): never {
  if (error instanceof AppError) {
    throw error;
  }

  const errName =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name: unknown }).name)
      : '';

  switch (errName) {
    case 'UsernameExistsException':
      throw new ConflictError('An account with this email already exists');
    case 'InvalidPasswordException':
      throw new ValidationError('Password does not meet security requirements');
    case 'CodeMismatchException':
    case 'ExpiredCodeException':
      throw new ValidationError('Invalid or expired verification code');
    case 'NotAuthorizedException':
    case 'UserNotFoundException':
      throw new UnauthorizedError('Invalid email or password');
    case 'UserNotConfirmedException':
      throw new ForbiddenError('Please verify your email address before logging in');
    case 'PasswordResetRequiredException':
      throw new ForbiddenError('Password reset is required for this account');
    case 'TooManyRequestsException':
    case 'LimitExceededException':
      throw new AppError('Too many requests. Please try again later.', 429, 'RATE_LIMITED');
    default:
      throw new AppError('Authentication service request failed', 502, 'AUTH_PROVIDER_ERROR');
  }
}

export function createCognitoService(
  clientOverride?: Pick<CognitoIdentityProviderClient, 'send'>
): CognitoService {
  const getClientAndConfig = () => {
    const env = getEnv();
    if (!env.COGNITO_CLIENT_ID) {
      throw new AppError(
        'Cognito client configuration is missing',
        500,
        'AUTH_CONFIGURATION_ERROR'
      );
    }

    const client =
      clientOverride ?? new CognitoIdentityProviderClient({ region: env.AWS_REGION });

    return {
      client,
      clientId: env.COGNITO_CLIENT_ID,
      userPoolId: env.COGNITO_USER_POOL_ID,
    };
  };

  return {
    async signUp(input: CognitoSignUpInput): Promise<CognitoSignUpResult> {
      const { client, clientId } = getClientAndConfig();
      try {
        const userAttributes = [
          { Name: 'email', Value: input.email },
          { Name: 'name', Value: input.fullName },
          ...(input.phone
            ? [{ Name: 'phone_number', Value: normalizeE164IndianPhone(input.phone) }]
            : []),
        ];

        const response = await client.send(
          new SignUpCommand({
            ClientId: clientId,
            Username: input.email,
            Password: input.password,
            UserAttributes: userAttributes,
          })
        );

        if (!response.UserSub) {
          throw new AppError('Cognito did not return a user identifier', 502, 'AUTH_PROVIDER_ERROR');
        }

        return {
          userSub: response.UserSub,
          userConfirmed: Boolean(response.UserConfirmed),
        };
      } catch (err) {
        mapCognitoError(err);
      }
    },

    async addUserToCitizenGroup(username: string): Promise<void> {
      return this.addUserToGroup(username, 'CITIZEN');
    },

    async addUserToGroup(
      username: string,
      groupName: 'ADMIN' | 'OFFICER' | 'CITIZEN'
    ): Promise<void> {
      const { client, userPoolId } = getClientAndConfig();
      if (!userPoolId) {
        return;
      }

      try {
        await client.send(
          new AdminAddUserToGroupCommand({
            UserPoolId: userPoolId,
            Username: username,
            GroupName: groupName,
          })
        );
      } catch (err) {
        mapCognitoError(err);
      }
    },

    async removeUserFromGroup(
      username: string,
      groupName: 'ADMIN' | 'OFFICER' | 'CITIZEN'
    ): Promise<void> {
      const { client, userPoolId } = getClientAndConfig();
      if (!userPoolId) {
        return;
      }

      try {
        await client.send(
          new AdminRemoveUserFromGroupCommand({
            UserPoolId: userPoolId,
            Username: username,
            GroupName: groupName,
          })
        );
      } catch (err) {
        mapCognitoError(err);
      }
    },

    async confirmSignUp(email: string, code: string): Promise<void> {
      const { client, clientId } = getClientAndConfig();
      try {
        await client.send(
          new ConfirmSignUpCommand({
            ClientId: clientId,
            Username: email,
            ConfirmationCode: code,
          })
        );
      } catch (err) {
        mapCognitoError(err);
      }
    },

    async login(email: string, password: string): Promise<CognitoLoginResult> {
      const { client, clientId } = getClientAndConfig();
      try {
        const response = await client.send(
          new InitiateAuthCommand({
            AuthFlow: 'USER_PASSWORD_AUTH',
            ClientId: clientId,
            AuthParameters: {
              USERNAME: email,
              PASSWORD: password,
            },
          })
        );

        const auth = response.AuthenticationResult;
        if (!auth?.AccessToken || !auth.IdToken) {
          throw new UnauthorizedError('Authentication tokens were not issued');
        }

        return {
          accessToken: auth.AccessToken,
          idToken: auth.IdToken,
          ...(auth.RefreshToken ? { refreshToken: auth.RefreshToken } : {}),
          expiresIn: auth.ExpiresIn ?? 3600,
          tokenType: auth.TokenType ?? 'Bearer',
        };
      } catch (err) {
        mapCognitoError(err);
      }
    },

    async refreshTokens(refreshToken: string): Promise<CognitoLoginResult> {
      const { client, clientId } = getClientAndConfig();

      try {
        const response = await client.send(
          new InitiateAuthCommand({
            AuthFlow: 'REFRESH_TOKEN_AUTH',
            ClientId: clientId,
            AuthParameters: {
              REFRESH_TOKEN: refreshToken,
            },
          })
        );

        const auth = response.AuthenticationResult;
        if (!auth?.AccessToken || !auth.IdToken) {
          throw new UnauthorizedError('Refreshed authentication tokens were not issued');
        }

        return {
          accessToken: auth.AccessToken,
          idToken: auth.IdToken,
          expiresIn: auth.ExpiresIn ?? 3600,
          tokenType: auth.TokenType ?? 'Bearer',
        };
      } catch (err) {
        mapCognitoError(err);
      }
    },

    async forgotPassword(email: string): Promise<void> {
      const { client, clientId } = getClientAndConfig();
      try {
        await client.send(
          new ForgotPasswordCommand({
            ClientId: clientId,
            Username: email.trim().toLowerCase(),
          })
        );
      } catch (err) {
        mapCognitoError(err);
      }
    },

    async confirmForgotPassword(
      email: string,
      code: string,
      newPassword: string
    ): Promise<void> {
      const { client, clientId } = getClientAndConfig();
      try {
        await client.send(
          new ConfirmForgotPasswordCommand({
            ClientId: clientId,
            Username: email.trim().toLowerCase(),
            ConfirmationCode: code.trim(),
            Password: newPassword,
          })
        );
      } catch (err) {
        mapCognitoError(err);
      }
    },

    async logout(accessToken: string): Promise<void> {
      const { client } = getClientAndConfig();
      try {
        await client.send(
          new GlobalSignOutCommand({
            AccessToken: accessToken,
          })
        );
      } catch (err) {
        mapCognitoError(err);
      }
    },
  };
}
