import { query } from './db.js';
import {
  computeArrivalRecommendation,
  type ArrivalRecommendationResult,
} from '../algorithms/arrival.js';
import {
  calculateQueueEta,
  type EtaCalculationResult,
  type EtaTokenInput,
} from '../algorithms/eta.js';
import type { QueueStatus, TokenStatus } from '../types.js';
import { ForbiddenError, NotFoundError } from '../utils/errors.js';
import { isValidCoordinates } from '../weather/weatherService.js';

interface QueueContextRow {
  queue_id: string;
  queue_status: QueueStatus;
  delay_minutes: number;
  average_service_minutes: number;
  created_by: string;
  is_assigned: boolean;
}

interface EtaTokenRow {
  id: string;
  token_number: number;
  queue_position: string | number | null;
  status: TokenStatus;
  serving_at: Date | string | null;
  completed_at: Date | string | null;
}

interface CitizenTokenLookupRow {
  id: string;
  queue_id: string;
  citizen_user_id: string;
  token_number: number;
  queue_position: string | number | null;
  status: TokenStatus;
  queue_status: QueueStatus;
  delay_minutes: number;
  average_service_minutes: number;
}

function toIso(v: Date | string | null): string | null {
  if (!v) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

function mapEtaTokens(rows: readonly EtaTokenRow[]): EtaTokenInput[] {
  return rows.map((r) => ({
    id: r.id,
    tokenNumber: r.token_number,
    queuePosition:
      r.queue_position !== null && r.queue_position !== undefined
        ? Number(r.queue_position)
        : r.token_number,
    status: r.status,
    servingAt: toIso(r.serving_at),
    completedAt: toIso(r.completed_at),
  }));
}

export async function getCitizenTokenEta(
  tokenId: string,
  citizenUserId: string,
  now: Date = new Date()
): Promise<EtaCalculationResult> {
  const tokenRes = await query<CitizenTokenLookupRow>(
    `
    SELECT
      t.id,
      t.queue_id,
      t.citizen_user_id,
      t.token_number,
      t.queue_position,
      t.status,
      q.status AS queue_status,
      COALESCE(q.delay_minutes, 0) AS delay_minutes,
      s.average_service_minutes
    FROM tokens t
    JOIN queues q ON q.id = t.queue_id
    JOIN services s ON s.id = q.service_id
    WHERE t.id = $1
    LIMIT 1
    `,
    [tokenId]
  );

  if (tokenRes.rows.length === 0) {
    throw new NotFoundError('Token not found');
  }

  const target = tokenRes.rows[0];
  if (target.citizen_user_id !== citizenUserId) {
    throw new ForbiddenError('You are not authorized to access ETA for this token');
  }

  const queueTokensRes = await query<EtaTokenRow>(
    `
    SELECT id, token_number, queue_position, status, serving_at, completed_at
    FROM tokens
    WHERE queue_id = $1
    ORDER BY COALESCE(queue_position, token_number) ASC, token_number ASC
    `,
    [target.queue_id]
  );

  return calculateQueueEta({
    queueId: target.queue_id,
    queueStatus: target.queue_status,
    tokens: mapEtaTokens(queueTokensRes.rows),
    fallbackServiceMinutes: target.average_service_minutes,
    delayMinutes: target.delay_minutes ?? 0,
    targetToken: {
      id: target.id,
      tokenNumber: target.token_number,
      queuePosition:
        target.queue_position !== null && target.queue_position !== undefined
          ? Number(target.queue_position)
          : target.token_number,
      status: target.status,
    },
    now,
  });
}

export async function getOfficerQueueEta(
  queueId: string,
  officerUserId: string,
  now: Date = new Date()
): Promise<EtaCalculationResult> {
  const qRes = await query<QueueContextRow>(
    `
    SELECT
      q.id AS queue_id,
      q.status AS queue_status,
      COALESCE(q.delay_minutes, 0) AS delay_minutes,
      s.average_service_minutes,
      f.created_by,
      EXISTS (
        SELECT 1 FROM facility_officers fo
        WHERE fo.facility_id = f.id
          AND fo.officer_user_id = $2
          AND fo.status = 'ACTIVE'
      ) AS is_assigned
    FROM queues q
    JOIN services s ON s.id = q.service_id
    JOIN facilities f ON f.id = s.facility_id
    WHERE q.id = $1
    LIMIT 1
    `,
    [queueId, officerUserId]
  );

  if (qRes.rows.length === 0) {
    throw new NotFoundError('Queue not found');
  }

  const q = qRes.rows[0];
  if (q.created_by !== officerUserId && !q.is_assigned) {
    throw new ForbiddenError('You are not authorized to access ETA for this queue');
  }

  const queueTokensRes = await query<EtaTokenRow>(
    `
    SELECT id, token_number, queue_position, status, serving_at, completed_at
    FROM tokens
    WHERE queue_id = $1
    ORDER BY COALESCE(queue_position, token_number) ASC, token_number ASC
    `,
    [queueId]
  );

  return calculateQueueEta({
    queueId: q.queue_id,
    queueStatus: q.queue_status,
    tokens: mapEtaTokens(queueTokensRes.rows),
    fallbackServiceMinutes: q.average_service_minutes,
    delayMinutes: q.delay_minutes ?? 0,
    now,
  });
}

export interface ArrivalBasePayload extends ArrivalRecommendationResult {
  facilityCoordinates: {
    latitude: number | null;
    longitude: number | null;
  };
}

export async function getCitizenArrivalRecommendation(
  tokenId: string,
  citizenUserId: string,
  now: Date = new Date()
): Promise<ArrivalBasePayload> {
  const tokenRes = await query<
    CitizenTokenLookupRow & { latitude: string | number | null; longitude: string | number | null }
  >(
    `
    SELECT
      t.id,
      t.queue_id,
      t.citizen_user_id,
      t.token_number,
      t.queue_position,
      t.status,
      q.status AS queue_status,
      COALESCE(q.delay_minutes, 0) AS delay_minutes,
      s.average_service_minutes,
      f.latitude,
      f.longitude
    FROM tokens t
    JOIN queues q ON q.id = t.queue_id
    JOIN services s ON s.id = q.service_id
    JOIN facilities f ON f.id = s.facility_id
    WHERE t.id = $1
    LIMIT 1
    `,
    [tokenId]
  );

  if (tokenRes.rows.length === 0) {
    throw new NotFoundError('Token not found');
  }

  const target = tokenRes.rows[0];
  if (target.citizen_user_id !== citizenUserId) {
    throw new ForbiddenError('You are not authorized to access arrival recommendation for this token');
  }

  const queueTokensRes = await query<EtaTokenRow>(
    `
    SELECT id, token_number, status, serving_at, completed_at
    FROM tokens
    WHERE queue_id = $1
    ORDER BY token_number ASC
    `,
    [target.queue_id]
  );

  const eta = calculateQueueEta({
    queueId: target.queue_id,
    queueStatus: target.queue_status,
    tokens: mapEtaTokens(queueTokensRes.rows),
    fallbackServiceMinutes: target.average_service_minutes,
    targetToken: {
      id: target.id,
      tokenNumber: target.token_number,
      status: target.status,
    },
    now,
  });

  const lat = target.latitude !== null ? Number(target.latitude) : null;
  const lon = target.longitude !== null ? Number(target.longitude) : null;
  const hasCoords = isValidCoordinates(lat, lon);

  // DB-connected Lambdas run inside PRIVATE_ISOLATED subnets (0 NAT) and never call Open-Meteo directly.
  // Weather enrichment is performed by the dedicated non-VPC WeatherFunction.
  const base = computeArrivalRecommendation({
    eta,
    weather: null,
    hasFacilityCoordinates: hasCoords,
    now,
  });

  return {
    ...base,
    facilityCoordinates: { latitude: lat, longitude: lon },
  };
}

export async function getOfficerArrivalOverview(
  queueId: string,
  officerUserId: string,
  now: Date = new Date()
): Promise<ArrivalBasePayload> {
  const qRes = await query<
    QueueContextRow & { latitude: string | number | null; longitude: string | number | null }
  >(
    `
    SELECT
      q.id AS queue_id,
      q.status AS queue_status,
      COALESCE(q.delay_minutes, 0) AS delay_minutes,
      s.average_service_minutes,
      f.created_by,
      f.latitude,
      f.longitude,
      EXISTS (
        SELECT 1 FROM facility_officers fo
        WHERE fo.facility_id = f.id
          AND fo.officer_user_id = $2
          AND fo.status = 'ACTIVE'
      ) AS is_assigned
    FROM queues q
    JOIN services s ON s.id = q.service_id
    JOIN facilities f ON f.id = s.facility_id
    WHERE q.id = $1
    LIMIT 1
    `,
    [queueId, officerUserId]
  );

  if (qRes.rows.length === 0) {
    throw new NotFoundError('Queue not found');
  }

  const q = qRes.rows[0];
  if (q.created_by !== officerUserId && !q.is_assigned) {
    throw new ForbiddenError('You are not authorized to access arrival overview for this queue');
  }

  const queueTokensRes = await query<EtaTokenRow>(
    `
    SELECT id, token_number, status, serving_at, completed_at
    FROM tokens
    WHERE queue_id = $1
    ORDER BY token_number ASC
    `,
    [queueId]
  );

  const eta = calculateQueueEta({
    queueId: q.queue_id,
    queueStatus: q.queue_status,
    tokens: mapEtaTokens(queueTokensRes.rows),
    fallbackServiceMinutes: q.average_service_minutes,
    now,
  });

  const lat = q.latitude !== null ? Number(q.latitude) : null;
  const lon = q.longitude !== null ? Number(q.longitude) : null;
  const hasCoords = isValidCoordinates(lat, lon);

  const base = computeArrivalRecommendation({
    eta,
    weather: null,
    hasFacilityCoordinates: hasCoords,
    now,
  });

  return {
    ...base,
    facilityCoordinates: { latitude: lat, longitude: lon },
  };
}
