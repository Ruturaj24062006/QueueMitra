import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { DEFAULT_AWS_REGION } from '../config/env.js';
import { query } from '../repositories/db.js';
import { logger } from '../utils/logger.js';

export interface SmsDispatchInput {
  phone?: string | null;
  message: string;
  notificationType: string;
  smsOptIn?: boolean;
  dedupeKey?: string;
}

export interface SmsDispatchResult {
  sent: boolean;
  skippedReason?: string;
  messageId?: string;
}

export interface SmsServiceDeps {
  snsClient?: Pick<SNSClient, 'send'>;
  queryFn?: typeof query;
  enabled?: boolean;
  region?: string;
}

export function normalizeIndianE164Phone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) {
    return `+91${digits}`;
  }
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]\d{9}$/.test(digits.slice(2))) {
    return `+${digits}`;
  }
  if (/^\+\d{10,15}$/.test(phone.trim())) {
    return phone.trim();
  }
  return null;
}

/**
 * Optional, non-blocking Amazon SNS direct-to-PhoneNumber SMS helper.
 * Uses PostgreSQL sms_dispatch_log (claim-before-send) for durable at-most-once
 * deduplication across Lambda cold starts, concurrent invocations, and EventBridge retries.
 * Primary PostgreSQL in-app notifications never fail if SMS or dedupe DB calls fail.
 */
export async function sendOptionalSmsNotification(
  input: SmsDispatchInput,
  deps: SmsServiceDeps = {}
): Promise<SmsDispatchResult> {
  const enabled = deps.enabled ?? process.env.SNS_SMS_ENABLED === 'true';
  if (!enabled) {
    return { sent: false, skippedReason: 'SNS_SMS_DISABLED' };
  }

  if (input.smsOptIn === false) {
    return { sent: false, skippedReason: 'USER_OPTED_OUT' };
  }

  const e164 = normalizeIndianE164Phone(input.phone);
  if (!e164) {
    return { sent: false, skippedReason: 'MISSING_OR_INVALID_PHONE' };
  }

  const runQuery = deps.queryFn ?? query;
  const dedupeKey = input.dedupeKey?.trim() || null;

  if (dedupeKey) {
    try {
      const claim = await runQuery<{ dedupe_key: string }>(
        `
        INSERT INTO sms_dispatch_log (dedupe_key, notification_type, status)
        VALUES ($1, $2, 'PENDING')
        ON CONFLICT (dedupe_key) DO NOTHING
        RETURNING dedupe_key
        `,
        [dedupeKey, input.notificationType]
      );
      if (claim.rows.length === 0) {
        return { sent: false, skippedReason: 'DUPLICATE_SUPPRESSED' };
      }
    } catch (err) {
      logger.warn('SMS dedupe claim failed; skipping optional SMS safely', {
        notificationType: input.notificationType,
        errorMessage: err instanceof Error ? err.message : 'Unknown error',
      });
      return { sent: false, skippedReason: 'DEDUPE_DB_ERROR' };
    }
  }

  const region = deps.region ?? process.env.AWS_REGION ?? DEFAULT_AWS_REGION;
  const client =
    deps.snsClient ??
    new SNSClient({
      region,
      maxAttempts: 2,
    });

  try {
    const res = await client.send(
      new PublishCommand({
        PhoneNumber: e164,
        Message: input.message.slice(0, 160),
        MessageAttributes: {
          'AWS.SNS.SMS.SMSType': {
            DataType: 'String',
            StringValue: 'Transactional',
          },
        },
      })
    );

    if (dedupeKey) {
      await runQuery(
        `
        UPDATE sms_dispatch_log
        SET status = 'SENT', message_id = $2, updated_at = NOW()
        WHERE dedupe_key = $1
        `,
        [dedupeKey, res.MessageId ?? null]
      ).catch(() => undefined);
    }

    logger.info('Optional SNS SMS notification dispatched', {
      notificationType: input.notificationType,
      messageId: res.MessageId ?? null,
    });

    return {
      sent: true,
      messageId: res.MessageId,
    };
  } catch (err) {
    if (dedupeKey) {
      await runQuery(
        `
        UPDATE sms_dispatch_log
        SET status = 'FAILED', updated_at = NOW()
        WHERE dedupe_key = $1
        `,
        [dedupeKey]
      ).catch(() => undefined);
    }

    logger.warn('Optional SNS SMS delivery failed; in-app notification preserved', {
      notificationType: input.notificationType,
      errorMessage: err instanceof Error ? err.message : 'Unknown error',
    });
    return {
      sent: false,
      skippedReason: 'SNS_PUBLISH_FAILED',
    };
  }
}
