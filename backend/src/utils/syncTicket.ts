import * as crypto from 'node:crypto';
import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { DEFAULT_AWS_REGION } from '../config/env.js';
import { ForbiddenError } from './errors.js';

export interface SyncTicketClaims {
  adminUserId: string;
  adminSub: string;
  officerId: string;
  email: string;
  action: 'ADD' | 'REMOVE';
  exp: number;
  nonce: string;
}

let cachedSecret: string | null = null;
const consumedNonces = new Map<string, number>();

export function clearSyncTicketCachesForTest(): void {
  cachedSecret = null;
  consumedNonces.clear();
}

function pruneExpiredNonces(now: number): void {
  for (const [nonce, exp] of consumedNonces.entries()) {
    if (exp <= now) {
      consumedNonces.delete(nonce);
    }
  }
}

async function resolveInternalSyncSecret(): Promise<string> {
  if (cachedSecret) return cachedSecret;

  const secretArn = process.env.INTERNAL_SYNC_SECRET_ARN?.trim();
  if (secretArn) {
    const region = process.env.AWS_REGION || DEFAULT_AWS_REGION;
    const client = new SecretsManagerClient({ region });
    const res = await client.send(new GetSecretValueCommand({ SecretId: secretArn }));
    if (!res.SecretString) {
      throw new Error('Internal sync secret is empty in Secrets Manager');
    }
    cachedSecret = res.SecretString;
    return cachedSecret;
  }

  const envSecret = process.env.INTERNAL_SYNC_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    cachedSecret = envSecret;
    return cachedSecret;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'INTERNAL_SYNC_SECRET_ARN or INTERNAL_SYNC_SECRET is required in production'
    );
  }

  // Deterministic dev/test-only fallback when running locally outside AWS
  return 'queuemitra-local-dev-sync-secret-only';
}

export async function signCognitoSyncTicket(
  input: Omit<SyncTicketClaims, 'exp' | 'nonce'>,
  ttlSeconds = 60
): Promise<string> {
  const secret = await resolveInternalSyncSecret();
  const payload: SyncTicketClaims = {
    ...input,
    email: input.email.trim().toLowerCase(),
    exp: Date.now() + ttlSeconds * 1000,
    nonce: crypto.randomUUID(),
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', secret)
    .update(payloadB64)
    .digest('base64url');

  return `${payloadB64}.${sigB64}`;
}

export async function verifyCognitoSyncTicket(
  ticket: string,
  expected: { adminSub: string; email: string; action: 'ADD' | 'REMOVE'; officerId?: string }
): Promise<SyncTicketClaims> {
  const parts = ticket.split('.');
  if (parts.length !== 2) {
    throw new ForbiddenError('Invalid Cognito sync authorization ticket');
  }

  const [payloadB64, sigB64] = parts;
  const secret = await resolveInternalSyncSecret();
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    throw new ForbiddenError('Invalid Cognito sync authorization signature');
  }

  let claims: SyncTicketClaims;
  try {
    claims = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as SyncTicketClaims;
  } catch {
    throw new ForbiddenError('Malformed Cognito sync authorization ticket');
  }

  const now = Date.now();
  if (typeof claims.exp !== 'number' || claims.exp <= now) {
    throw new ForbiddenError('Cognito sync authorization ticket has expired');
  }

  if (typeof claims.adminSub !== 'string' || claims.adminSub !== expected.adminSub) {
    throw new ForbiddenError('Cognito sync authorization ticket does not match caller');
  }

  if (expected.officerId && claims.officerId !== expected.officerId) {
    throw new ForbiddenError('Cognito sync authorization ticket does not match target officer');
  }

  if (
    typeof claims.email !== 'string' ||
    claims.email.toLowerCase() !== expected.email.trim().toLowerCase() ||
    claims.action !== expected.action
  ) {
    throw new ForbiddenError('Cognito sync authorization ticket does not match target operation');
  }

  if (typeof claims.nonce !== 'string' || claims.nonce.length === 0) {
    throw new ForbiddenError('Cognito sync authorization ticket is missing nonce');
  }

  pruneExpiredNonces(now);
  if (consumedNonces.has(claims.nonce)) {
    throw new ForbiddenError('Cognito sync authorization ticket has already been used');
  }
  consumedNonces.set(claims.nonce, claims.exp);

  return claims;
}
