// Local E2E HTTP adapter wrapping QueueMitra's real Lambda handlers + PostgreSQL 16.
// Test-only harness: never deployed to AWS and never connects to AWS RDS or Cognito.

process.env.NODE_ENV ??= 'test';
process.env.AWS_REGION ??= 'ap-southeast-2';
process.env.DATABASE_HOST ??= '127.0.0.1';
process.env.DATABASE_PORT ??= '5433';
process.env.DATABASE_NAME ??= 'queuemitra_test';
process.env.DATABASE_USER ??= 'queuemitra_dev';
process.env.DATABASE_PASSWORD ??= 'queuemitra_local_pw';
process.env.DATABASE_SSL ??= 'false';
process.env.COGNITO_USER_POOL_ID ??= 'ap-southeast-2_localE2ePool';
process.env.COGNITO_CLIENT_ID ??= 'local-e2e-client-id';

import * as crypto from 'node:crypto';
import * as http from 'node:http';
import * as path from 'node:path';
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { runMigrations } from '../../backend/src/db/migrator.js';
import { handler as accountHandler } from '../../backend/src/handlers/account.js';
import { handler as adminHandler } from '../../backend/src/handlers/admin.js';
import { handler as citizenHandler } from '../../backend/src/handlers/citizen.js';
import { handler as cognitoAdminHandler } from '../../backend/src/handlers/cognitoAdmin.js';
import { handler as healthHandler } from '../../backend/src/handlers/health.js';
import { handler as officerHandler } from '../../backend/src/handlers/officer.js';
import { handler as publicHandler } from '../../backend/src/handlers/public.js';
import { handler as weatherHandler } from '../../backend/src/handlers/weather.js';
import { getPool, withTransaction } from '../../backend/src/repositories/db.js';
import type {
  CognitoLoginResult,
  CognitoService,
  CognitoSignUpInput,
  CognitoSignUpResult,
} from '../../backend/src/services/cognitoAuth.js';
import { UnauthorizedError } from '../../backend/src/utils/errors.js';
import { getBusinessDateIST } from '../../backend/src/utils/date.js';
import type { WeatherProvider } from '../../backend/src/weather/weatherProvider.js';
import { WeatherService, clearWeatherCache } from '../../backend/src/weather/weatherService.js';

export const E2E_PORT = Number(process.env.E2E_API_PORT ?? 3001);
export const E2E_PASSWORD = 'TestPassword!123';

interface LocalCognitoUser {
  sub: string;
  email: string;
  password: string;
  confirmed: boolean;
  groups: Set<'ADMIN' | 'OFFICER' | 'CITIZEN'>;
}

const localUsersByEmail = new Map<string, LocalCognitoUser>();
let weatherShouldFail = false;

function encodeLocalJwt(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${header}.${payload}.local-e2e-sig`;
}

function decodeLocalJwt(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
  } catch {
    return null;
  }
}

const localCognitoService: CognitoService = {
  async signUp(input: CognitoSignUpInput): Promise<CognitoSignUpResult> {
    const email = input.email.trim().toLowerCase();
    const sub = `e2e-sub-${crypto.randomUUID()}`;
    localUsersByEmail.set(email, {
      sub,
      email,
      password: input.password,
      confirmed: false,
      groups: new Set(),
    });
    return { userSub: sub, userConfirmed: false };
  },
  async addUserToCitizenGroup(username: string): Promise<void> {
    const user = localUsersByEmail.get(username.trim().toLowerCase());
    if (user) user.groups.add('CITIZEN');
  },
  async addUserToGroup(
    username: string,
    groupName: 'ADMIN' | 'OFFICER' | 'CITIZEN'
  ): Promise<void> {
    const user = localUsersByEmail.get(username.trim().toLowerCase());
    if (user) user.groups.add(groupName);
  },
  async removeUserFromGroup(
    username: string,
    groupName: 'ADMIN' | 'OFFICER' | 'CITIZEN'
  ): Promise<void> {
    const user = localUsersByEmail.get(username.trim().toLowerCase());
    if (user) user.groups.delete(groupName);
  },
  async confirmSignUp(email: string): Promise<void> {
    const user = localUsersByEmail.get(email.trim().toLowerCase());
    if (user) user.confirmed = true;
  },
  async login(email: string, password: string): Promise<CognitoLoginResult> {
    const user = localUsersByEmail.get(email.trim().toLowerCase());
    if (!user || user.password !== password) {
      throw new UnauthorizedError('Invalid email or password');
    }
    if (!user.confirmed) {
      throw new UnauthorizedError('Email address is not verified yet');
    }
    const idToken = encodeLocalJwt({
      sub: user.sub,
      email: user.email,
      'cognito:groups': Array.from(user.groups),
    });
    const accessToken = encodeLocalJwt({
      sub: user.sub,
      token_use: 'access',
    });
    return {
      accessToken,
      idToken,
      refreshToken: 'local-e2e-refresh',
      expiresIn: 3600,
      tokenType: 'Bearer',
    };
  },
  async forgotPassword(): Promise<void> {
    // No-op in local test harness
  },
  async confirmForgotPassword(email: string, _code: string, newPassword: string): Promise<void> {
    const user = localUsersByEmail.get(email.trim().toLowerCase());
    if (user) user.password = newPassword;
  },
  async logout(): Promise<void> {
    // No-op in local test harness
  },
};

const localWeatherProvider: WeatherProvider = {
  name: 'local-e2e-weather',
  async fetchWeather(latitude: number, longitude: number) {
    if (weatherShouldFail) {
      throw new Error('Simulated weather upstream outage');
    }
    const nowIso = new Date().toISOString();
    return {
      provider: 'local-e2e-weather',
      latitude,
      longitude,
      timezone: 'Asia/Kolkata',
      observedAt: nowIso,
      fetchedAt: nowIso,
      temperatureC: 4.5,
      apparentTemperatureC: 1.5,
      precipitationMm: 0.4,
      precipitationProbability: 45,
      windSpeedKmh: 16,
      visibilityMeters: 600,
      weatherCode: 45,
      condition: 'Winter Fog',
      category: 'FOG',
      hourlyForecast: [],
    };
  },
};

const localWeatherService = new WeatherService({
  provider: localWeatherProvider,
  cacheTtlMs: 0,
});

export const E2E_IDS = {
  adminId: 'e2e00001-0000-4000-8000-000000000001',
  officerId: 'e2e00001-0000-4000-8000-000000000002',
  pendingOfficerId: 'e2e00001-0000-4000-8000-000000000003',
  citizen1Id: 'e2e00001-0000-4000-8000-000000000004',
  citizen2Id: 'e2e00001-0000-4000-8000-000000000005',
  hospitalId: 'e2e00002-0000-4000-8000-000000000001',
  rationShopId: 'e2e00002-0000-4000-8000-000000000002',
  pendingFacilityId: 'e2e00002-0000-4000-8000-000000000003',
  opdServiceId: 'e2e00003-0000-4000-8000-000000000001',
  feverServiceId: 'e2e00003-0000-4000-8000-000000000002',
  rationServiceId: 'e2e00003-0000-4000-8000-000000000003',
  opdQueueId: 'e2e00004-0000-4000-8000-000000000001',
  feverQueueId: 'e2e00004-0000-4000-8000-000000000002',
  rationClosedQueueId: 'e2e00004-0000-4000-8000-000000000003',
} as const;

export async function resetE2eDatabase(): Promise<void> {
  const pool = await getPool();
  const migrationsDir = path.resolve(process.cwd(), 'backend/migrations');
  await runMigrations(pool, migrationsDir);

  weatherShouldFail = false;
  clearWeatherCache();
  localUsersByEmail.clear();

  const seedAccounts: Array<{
    id: string;
    sub: string;
    fullName: string;
    email: string;
    phone: string;
    role: 'ADMIN' | 'OFFICER' | 'CITIZEN';
    isActive: boolean;
  }> = [
    {
      id: E2E_IDS.adminId,
      sub: 'e2e-admin-sub',
      fullName: 'E2E State Admin',
      email: 'admin.e2e@queuemitra.test',
      phone: '+919800000001',
      role: 'ADMIN',
      isActive: true,
    },
    {
      id: E2E_IDS.officerId,
      sub: 'e2e-officer-sub',
      fullName: 'E2E Clinic Officer',
      email: 'officer.e2e@queuemitra.test',
      phone: '+919800000002',
      role: 'OFFICER',
      isActive: true,
    },
    {
      id: E2E_IDS.pendingOfficerId,
      sub: 'e2e-pending-officer-sub',
      fullName: 'E2E Pending Officer',
      email: 'pending.officer.e2e@queuemitra.test',
      phone: '+919800000003',
      role: 'OFFICER',
      isActive: false,
    },
    {
      id: E2E_IDS.citizen1Id,
      sub: 'e2e-citizen1-sub',
      fullName: 'Aarav Citizen E2E',
      email: 'citizen1.e2e@queuemitra.test',
      phone: '+919800000004',
      role: 'CITIZEN',
      isActive: true,
    },
    {
      id: E2E_IDS.citizen2Id,
      sub: 'e2e-citizen2-sub',
      fullName: 'Meera Citizen E2E',
      email: 'citizen2.e2e@queuemitra.test',
      phone: '+919800000005',
      role: 'CITIZEN',
      isActive: true,
    },
  ];

  for (const acc of seedAccounts) {
    localUsersByEmail.set(acc.email, {
      sub: acc.sub,
      email: acc.email,
      password: E2E_PASSWORD,
      confirmed: true,
      groups: new Set(acc.isActive ? [acc.role] : []),
    });
  }

  const today = getBusinessDateIST();

  await withTransaction(async (client) => {
    await client.query(
      `TRUNCATE TABLE audit_logs, notifications, tokens, queues, services, facility_officers, facility_operating_hours, facilities, users RESTART IDENTITY CASCADE`
    );

    for (const acc of seedAccounts) {
      await client.query(
        `INSERT INTO users (id, cognito_sub, full_name, email, phone, role, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [acc.id, acc.sub, acc.fullName, acc.email, acc.phone, acc.role, acc.isActive]
      );
    }

    await client.query(
      `INSERT INTO facilities (
        id, name, category, description, address, city, state, postal_code,
        latitude, longitude, approval_status, operating_status, created_by, approved_by
      ) VALUES
      (
        $1, 'Himalayan Valley Community Clinic (E2E)', 'HOSPITAL',
        'Heated waiting hall and winter OPD services', 'Mall Road, Ridge Sector', 'Shimla', 'Himachal Pradesh', '171001',
        31.1048, 77.1734, 'APPROVED', 'OPEN', $4, $5
      ),
      (
        $2, 'Snowline Fair Price Shop (E2E)', 'RATION_SHOP',
        'Public distribution ration counter', 'Lower Bazaar Road', 'Shimla', 'Himachal Pradesh', '171001',
        31.1100, 77.1800, 'APPROVED', 'OPEN', $4, $5
      ),
      (
        $3, 'Kufri Tehsil Seva Kendra (E2E)', 'GOVERNMENT_OFFICE',
        'Pending citizen certificate centre', 'NH-5 Main Chowk', 'Kufri', 'Himachal Pradesh', '171012',
        31.0979, 77.2678, 'PENDING', 'OPEN', $4, NULL
      )`,
      [
        E2E_IDS.hospitalId,
        E2E_IDS.rationShopId,
        E2E_IDS.pendingFacilityId,
        E2E_IDS.officerId,
        E2E_IDS.adminId,
      ]
    );

    await client.query(
      `INSERT INTO facility_officers (facility_id, officer_user_id, status)
       VALUES ($1, $3, 'ACTIVE'), ($2, $3, 'ACTIVE')`,
      [E2E_IDS.hospitalId, E2E_IDS.rationShopId, E2E_IDS.officerId]
    );

    const days = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
    for (const day of days) {
      await client.query(
        `INSERT INTO facility_operating_hours (facility_id, day_of_week, opening_time, closing_time, is_closed)
         VALUES ($1, $2, '08:00', '18:00', false)`,
        [E2E_IDS.hospitalId, day]
      );
    }

    await client.query(
      `INSERT INTO services (id, facility_id, name, description, average_service_minutes, daily_capacity, is_active)
       VALUES
       ($1, $4, 'General OPD', 'Primary winter consultation', 10, 10, true),
       ($2, $4, 'Winter Fever Clinic', 'Priority cold & fever screening', 15, 2, true),
       ($3, $5, 'Monthly Ration Distribution', 'Subsidized grain issuance', 12, 15, true)`,
      [
        E2E_IDS.opdServiceId,
        E2E_IDS.feverServiceId,
        E2E_IDS.rationServiceId,
        E2E_IDS.hospitalId,
        E2E_IDS.rationShopId,
      ]
    );

    await client.query(
      `INSERT INTO queues (id, service_id, queue_date, status, current_token_number, next_token_number)
       VALUES
       ($1, $4, $7, 'OPEN', 0, 1),
       ($2, $5, $7, 'OPEN', 0, 1),
       ($3, $6, $7, 'CLOSED', 0, 1)`,
      [
        E2E_IDS.opdQueueId,
        E2E_IDS.feverQueueId,
        E2E_IDS.rationClosedQueueId,
        E2E_IDS.opdServiceId,
        E2E_IDS.feverServiceId,
        E2E_IDS.rationServiceId,
        today,
      ]
    );
  }, pool);
}

function matchPathParams(
  path: string,
  patterns: Array<{ regex: RegExp; keys: string[] }>
): Record<string, string> {
  for (const { regex, keys } of patterns) {
    const match = regex.exec(path);
    if (match) {
      const params: Record<string, string> = {};
      keys.forEach((key, idx) => {
        params[key] = decodeURIComponent(match[idx + 1]);
      });
      return params;
    }
  }
  return {};
}

const ROUTE_PARAM_PATTERNS: Array<{ regex: RegExp; keys: string[] }> = [
  { regex: /^\/api\/notifications\/([^/]+)\/read$/, keys: ['notificationId'] },
  { regex: /^\/api\/admin\/categories\/([^/]+)$/, keys: ['code'] },
  { regex: /^\/api\/admin\/officers\/([^/]+)\/(?:approve|reject|status)$/, keys: ['officerId'] },
  { regex: /^\/api\/admin\/facilities\/([^/]+)(?:\/(?:approve|reject))?$/, keys: ['id'] },
  { regex: /^\/api\/officer\/facilities\/([^/]+)\/(?:services|operating-hours)$/, keys: ['facilityId'] },
  { regex: /^\/api\/officer\/facilities\/([^/]+)$/, keys: ['id'] },
  { regex: /^\/api\/officer\/services\/([^/]+)\/queue\/(?:open|today)$/, keys: ['serviceId'] },
  { regex: /^\/api\/officer\/services\/([^/]+)$/, keys: ['serviceId'] },
  {
    regex: /^\/api\/officer\/queues\/([^/]+)\/tokens\/([^/]+)\/(?:arrive|start|complete|no-show)$/,
    keys: ['queueId', 'tokenId'],
  },
  {
    regex: /^\/api\/officer\/queues\/([^/]+)\/(?:pause|resume|close|call-next|tokens|eta|arrival-overview|delay|walk-in)$/,
    keys: ['queueId'],
  },
  {
    regex: /^\/api\/public\/facilities\/(?!alternatives$)([^/]+)\/(?:services|operating-hours)$/,
    keys: ['facilityId'],
  },
  { regex: /^\/api\/public\/facilities\/(?!alternatives$)([^/]+)$/, keys: ['facilityId'] },
  { regex: /^\/api\/public\/services\/([^/]+)\/queue\/today$/, keys: ['serviceId'] },
  { regex: /^\/api\/citizen\/queues\/([^/]+)\/tokens$/, keys: ['queueId'] },
  {
    regex: /^\/api\/citizen\/tokens\/([^/]+)\/(?:cancel|rejoin|eta|arrival-recommendation)$/,
    keys: ['tokenId'],
  },
  { regex: /^\/api\/citizen\/tokens\/([^/]+)$/, keys: ['tokenId'] },
];

async function readBody(req: http.IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length === 0) return undefined;
  return Buffer.concat(chunks).toString('utf8');
}

function sendLambdaResponse(
  res: http.ServerResponse,
  result: APIGatewayProxyStructuredResultV2
): void {
  const statusCode = result.statusCode ?? 200;
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    ...(result.headers ?? {}),
  });
  res.end(result.body ?? '');
}

async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    });
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url ?? '/', `http://127.0.0.1:${E2E_PORT}`);
  const rawPath = parsedUrl.pathname;
  const method = (req.method ?? 'GET').toUpperCase();
  const body = await readBody(req);

  if (method === 'POST' && rawPath === '/__e2e/reset') {
    await resetE2eDatabase();
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ ok: true, ids: E2E_IDS }));
    return;
  }

  if (method === 'POST' && rawPath === '/__e2e/weather-mode') {
    const parsed = body ? (JSON.parse(body) as { fail?: boolean }) : {};
    weatherShouldFail = Boolean(parsed.fail);
    clearWeatherCache();
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ ok: true, weatherShouldFail }));
    return;
  }

  const queryStringParameters: Record<string, string> = {};
  parsedUrl.searchParams.forEach((value, key) => {
    queryStringParameters[key] = value;
  });

  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (typeof v === 'string') headers[k] = v;
  }

  const authHeader = headers.authorization ?? headers.Authorization;
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const jwtClaims = bearerToken ? decodeLocalJwt(bearerToken) : null;

  const baseEvent: APIGatewayProxyEventV2WithJWTAuthorizer = {
    version: '2.0',
    routeKey: `${method} ${rawPath}`,
    rawPath,
    rawQueryString: parsedUrl.search.replace(/^\?/, ''),
    headers,
    queryStringParameters: Object.keys(queryStringParameters).length > 0 ? queryStringParameters : undefined,
    pathParameters: matchPathParams(rawPath, ROUTE_PARAM_PATTERNS),
    body,
    isBase64Encoded: false,
    requestContext: {
      accountId: '000000000000',
      apiId: 'local-e2e',
      domainName: '127.0.0.1',
      domainPrefix: 'local',
      http: {
        method,
        path: rawPath,
        protocol: 'HTTP/1.1',
        sourceIp: '127.0.0.1',
        userAgent: headers['user-agent'] ?? 'playwright',
      },
      requestId: crypto.randomUUID(),
      routeKey: `${method} ${rawPath}`,
      stage: '$default',
      time: new Date().toISOString(),
      timeEpoch: Date.now(),
      authorizer: {
        jwt: {
          claims: (jwtClaims ?? {}) as Record<string, string | number | boolean | string[]>,
          scopes: [],
        },
      },
    },
  };

  let result: APIGatewayProxyStructuredResultV2;
  if (rawPath === '/health') {
    result = await healthHandler(baseEvent as unknown as APIGatewayProxyEventV2);
  } else if (rawPath.startsWith('/api/account') || rawPath.startsWith('/api/notifications')) {
    result = await accountHandler(baseEvent, { cognito: localCognitoService });
  } else if (rawPath === '/api/admin/cognito/officers/sync-group') {
    result = await cognitoAdminHandler(baseEvent, { cognito: localCognitoService });
  } else if (rawPath.startsWith('/api/admin')) {
    result = await adminHandler(baseEvent, { cognito: localCognitoService });
  } else if (rawPath.startsWith('/api/officer')) {
    result = await officerHandler(baseEvent);
  } else if (rawPath.startsWith('/api/citizen')) {
    result = await citizenHandler(baseEvent);
  } else if (rawPath.startsWith('/api/public/weather')) {
    result = await weatherHandler(baseEvent as unknown as APIGatewayProxyEventV2, {
      weatherService: localWeatherService,
    });
  } else if (rawPath.startsWith('/api/public')) {
    result = await publicHandler(baseEvent as unknown as APIGatewayProxyEventV2);
  } else {
    result = {
      statusCode: 404,
      body: JSON.stringify({ success: false, message: 'Route not found' }),
    };
  }

  sendLambdaResponse(res, result);
}

async function main(): Promise<void> {
  await resetE2eDatabase();
  const server = http.createServer((req, res) => {
    void handleRequest(req, res).catch((err) => {
      console.error('[localE2eServer] unhandled error:', err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ success: false, message: 'Internal E2E server error' }));
      }
    });
  });

  server.listen(E2E_PORT, '127.0.0.1', () => {
    console.log(`[localE2eServer] Listening on http://127.0.0.1:${E2E_PORT}`);
  });
}

void main();
