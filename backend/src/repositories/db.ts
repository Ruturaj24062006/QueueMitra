import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  GetSecretValueCommand,
  SecretsManagerClient,
} from '@aws-sdk/client-secrets-manager';
import { Pool, type PoolClient, type PoolConfig, type QueryResult, type QueryResultRow } from 'pg';
import { getEnv } from '../config/env.js';
import { logger } from '../utils/logger.js';

interface RdsSecretPayload {
  username: string;
  password: string;
  host?: string;
  port?: number;
  dbname?: string;
}

let cachedPool: Pool | null = null;
let poolInitPromise: Promise<Pool> | null = null;

async function fetchDbCredentialsFromSecretsManager(
  secretArn: string,
  region: string
): Promise<RdsSecretPayload> {
  const client = new SecretsManagerClient({ region });
  const response = await client.send(new GetSecretValueCommand({ SecretId: secretArn }));

  if (!response.SecretString) {
    throw new Error('Database secret string is empty in Secrets Manager');
  }

  const parsed = JSON.parse(response.SecretString) as Partial<RdsSecretPayload>;
  if (!parsed.username || !parsed.password) {
    throw new Error('Database secret is missing required username or password');
  }

  return {
    username: parsed.username,
    password: parsed.password,
    host: parsed.host,
    port: parsed.port,
    dbname: parsed.dbname,
  };
}

function loadRdsCaBundle(customPath?: string): string {
  const candidates = [
    customPath,
    path.resolve(process.cwd(), 'certs/rds-global-bundle.pem'),
    path.resolve(process.cwd(), 'backend/certs/rds-global-bundle.pem'),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const pem = fs.readFileSync(candidate, 'utf8');
      if (pem.includes('-----BEGIN CERTIFICATE-----')) {
        return pem;
      }
    }
  }

  throw new Error(
    'PostgreSQL TLS verification is required, but no valid RDS CA certificate bundle (rds-global-bundle.pem) was found. Set DATABASE_SSL_CA_PATH or package certs/rds-global-bundle.pem.'
  );
}

async function buildPoolConfig(): Promise<PoolConfig> {
  const env = getEnv();

  let host = env.DATABASE_HOST;
  let port = env.DATABASE_PORT;
  let database = env.DATABASE_NAME;
  let user = env.DATABASE_USER;
  let password = env.DATABASE_PASSWORD;
  let useSsl = env.NODE_ENV === 'production';

  if (env.DATABASE_SECRET_ARN) {
    const secret = await fetchDbCredentialsFromSecretsManager(
      env.DATABASE_SECRET_ARN,
      env.AWS_REGION
    );
    host = host ?? secret.host;
    port = secret.port ?? port;
    database = secret.dbname ?? database;
    user = secret.username;
    password = secret.password;
    useSsl = true;
  }

  if (!host || !user || !password) {
    throw new Error(
      'Incomplete PostgreSQL configuration. Provide DATABASE_SECRET_ARN or local DATABASE_HOST, DATABASE_USER, and DATABASE_PASSWORD.'
    );
  }

  const sslConfig = useSsl
    ? {
        rejectUnauthorized: true,
        ca: loadRdsCaBundle(env.DATABASE_SSL_CA_PATH),
      }
    : false;

  return {
    host,
    port,
    database,
    user,
    password,
    // Keep pool size small per Lambda execution environment to avoid exhausting RDS max_connections
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    ssl: sslConfig,
  };
}

/**
 * Returns a shared PostgreSQL connection pool reused across warm AWS Lambda invocations.
 * Never logs database credentials or creates a new pool per request.
 */
export async function getPool(): Promise<Pool> {
  if (cachedPool) {
    return cachedPool;
  }

  if (!poolInitPromise) {
    poolInitPromise = (async () => {
      const config = await buildPoolConfig();
      const pool = new Pool(config);

      pool.on('error', (err) => {
        logger.error('Unexpected PostgreSQL pool error', {
          errorMessage: err.message,
        });
      });

      cachedPool = pool;
      return pool;
    })().finally(() => {
      poolInitPromise = null;
    });
  }

  return poolInitPromise;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: readonly unknown[]
): Promise<QueryResult<T>> {
  const pool = await getPool();
  return pool.query<T>(text, params ? [...params] : undefined);
}

/**
 * Executes a callback inside a PostgreSQL transaction (BEGIN / COMMIT / ROLLBACK).
 * Designed for atomic operations such as queue row locking (SELECT ... FOR UPDATE)
 * and sequential token allocation.
 */
export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
  poolOverride?: Pick<Pool, 'connect'>
): Promise<T> {
  const pool = poolOverride ?? (await getPool());
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  if (cachedPool) {
    await cachedPool.end();
    cachedPool = null;
  }
}
