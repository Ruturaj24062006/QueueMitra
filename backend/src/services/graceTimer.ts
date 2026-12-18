import { withTransaction } from '../repositories/db.js';
import { createInAppNotification } from '../repositories/notificationRepo.js';
import { logger } from '../utils/logger.js';

export const DEFAULT_NORMAL_GRACE_MINUTES = 10;
export const DEFAULT_FOG_GRACE_MINUTES = 20;

export interface GraceWeatherHint {
  weatherCode?: number | null;
  visibilityMeters?: number | null;
}

export interface GraceConfig {
  normalGraceMinutes?: number;
  fogGraceMinutes?: number;
}

export function isFogCondition(weather: GraceWeatherHint | null | undefined): boolean {
  if (!weather) return false;
  if (weather.weatherCode === 45 || weather.weatherCode === 48) return true;
  if (
    typeof weather.visibilityMeters === 'number' &&
    Number.isFinite(weather.visibilityMeters) &&
    weather.visibilityMeters < 1000
  ) {
    return true;
  }
  return false;
}

export function resolveGracePeriodMinutes(
  weather: GraceWeatherHint | null | undefined,
  config: GraceConfig = {}
): { graceMinutes: number; isFogExtended: boolean; reason: string } {
  const normal =
    config.normalGraceMinutes ??
    (Number(process.env.NORMAL_GRACE_MINUTES) || DEFAULT_NORMAL_GRACE_MINUTES);
  const fog =
    config.fogGraceMinutes ??
    (Number(process.env.FOG_GRACE_MINUTES) || DEFAULT_FOG_GRACE_MINUTES);

  if (isFogCondition(weather)) {
    return {
      graceMinutes: fog,
      isFogExtended: true,
      reason: `Extended ${fog}-minute grace period applied due to fog/low visibility.`,
    };
  }

  return {
    graceMinutes: normal,
    isFogExtended: false,
    reason: weather
      ? `Standard ${normal}-minute grace period applied.`
      : `Weather unavailable; fallback standard ${normal}-minute grace period applied.`,
  };
}

export async function startTokenGracePeriod(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> },
  params: {
    tokenId: string;
    weather?: GraceWeatherHint | null;
    now?: Date;
  }
): Promise<{ graceMinutes: number; isFogExtended: boolean; graceExpiresAt: string } | null> {
  const now = params.now ?? new Date();
  const { graceMinutes, isFogExtended } = resolveGracePeriodMinutes(params.weather);
  const expiresAt = new Date(now.getTime() + graceMinutes * 60_000).toISOString();

  const res = await client.query(
    `
    UPDATE tokens
    SET called_at = COALESCE(called_at, $2::timestamptz),
        grace_minutes = COALESCE(grace_minutes, $3),
        grace_expires_at = COALESCE(grace_expires_at, $4::timestamptz),
        updated_at = NOW()
    WHERE id = $1
      AND status = 'BOOKED'
      AND grace_expires_at IS NULL
    RETURNING id
    `,
    [params.tokenId, now.toISOString(), graceMinutes, expiresAt]
  );

  if (res.rows.length === 0) return null;
  return { graceMinutes, isFogExtended, graceExpiresAt: expiresAt };
}

export interface GraceTimerOutcome {
  tokenId: string;
  queueId: string;
  markedNoShow: boolean;
  reason: string;
}

/**
 * Idempotently marks a called token NO_SHOW if its grace period has expired
 * and the citizen has not arrived, started service, completed, or cancelled.
 */
export async function processExpiredGraceToken(
  tokenId: string,
  queueId: string,
  now: Date = new Date(),
  txRunner = withTransaction
): Promise<GraceTimerOutcome> {
  return txRunner(async (client) => {
    const tokenRes = await client.query<{
      id: string;
      queue_id: string;
      citizen_user_id: string | null;
      token_number: number;
      status: string;
      grace_expires_at: Date | string | null;
      queue_status: string;
    }>(
      `
      SELECT
        t.id,
        t.queue_id,
        t.citizen_user_id,
        t.token_number,
        t.status,
        t.grace_expires_at,
        q.status AS queue_status
      FROM tokens t
      JOIN queues q ON q.id = t.queue_id
      WHERE t.id = $1 AND t.queue_id = $2
      FOR UPDATE OF t, q
      `,
      [tokenId, queueId]
    );

    if (tokenRes.rows.length === 0) {
      return { tokenId, queueId, markedNoShow: false, reason: 'Token not found' };
    }

    const token = tokenRes.rows[0];
    if (token.status !== 'BOOKED') {
      return {
        tokenId,
        queueId,
        markedNoShow: false,
        reason: `Token already in status ${token.status}; no action taken`,
      };
    }

    if (token.queue_status !== 'OPEN') {
      return {
        tokenId,
        queueId,
        markedNoShow: false,
        reason: `Queue is ${token.queue_status}; skipping automatic no-show`,
      };
    }

    if (!token.grace_expires_at) {
      return {
        tokenId,
        queueId,
        markedNoShow: false,
        reason: 'Token has no active grace timer',
      };
    }

    const expiresAtMs = new Date(token.grace_expires_at).getTime();
    if (Number.isNaN(expiresAtMs) || expiresAtMs > now.getTime()) {
      return {
        tokenId,
        queueId,
        markedNoShow: false,
        reason: 'Grace period has not expired yet',
      };
    }

    await client.query(
      `UPDATE tokens SET status = 'NO_SHOW', updated_at = NOW() WHERE id = $1`,
      [tokenId]
    );

    await client.query(
      `
      INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
      VALUES (NULL, 'AUTO_NO_SHOW_GRACE_EXPIRED', 'TOKEN', $1, $2::jsonb)
      `,
      [
        tokenId,
        JSON.stringify({
          queueId,
          tokenNumber: token.token_number,
          expiredAt: new Date(expiresAtMs).toISOString(),
        }),
      ]
    );

    if (token.citizen_user_id) {
      await createInAppNotification(client, {
        userId: token.citizen_user_id,
        title: `Token #${token.token_number} Marked No-Show`,
        message: `Your grace period expired before arrival. You may rejoin the queue from My Tokens if the queue is still open.`,
        notificationType: 'TOKEN_NO_SHOW',
      });
    }

    logger.info('Grace timer marked token NO_SHOW', {
      tokenId,
      queueId,
      tokenNumber: token.token_number,
    });

    return {
      tokenId,
      queueId,
      markedNoShow: true,
      reason: 'Grace period expired; token marked NO_SHOW',
    };
  });
}
