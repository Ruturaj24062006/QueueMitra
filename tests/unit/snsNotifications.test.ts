import { describe, expect, it, vi } from 'vitest';
import {
  normalizeIndianE164Phone,
  sendOptionalSmsNotification,
} from '../../backend/src/notifications/snsNotificationService.js';

describe('Step 9.1: Direct SNS SMS Delivery & Durable Deduplication', () => {
  it('normalizes valid Indian mobile numbers to E.164 and rejects invalid ones', () => {
    expect(normalizeIndianE164Phone('9876543210')).toBe('+919876543210');
    expect(normalizeIndianE164Phone('919876543210')).toBe('+919876543210');
    expect(normalizeIndianE164Phone('+919876543210')).toBe('+919876543210');
    expect(normalizeIndianE164Phone('12345')).toBeNull();
    expect(normalizeIndianE164Phone(null)).toBeNull();
  });

  it('skips SMS when disabled, user opted out, or phone is missing', async () => {
    const snsClient = { send: vi.fn() };
    const queryFn = vi.fn();

    expect(
      await sendOptionalSmsNotification(
        { phone: '9876543210', message: 'Test', notificationType: 'TOKEN_BOOKED' },
        { snsClient, queryFn: queryFn as never, enabled: false }
      )
    ).toEqual({ sent: false, skippedReason: 'SNS_SMS_DISABLED' });

    expect(
      await sendOptionalSmsNotification(
        {
          phone: '9876543210',
          message: 'Test',
          notificationType: 'TOKEN_BOOKED',
          smsOptIn: false,
        },
        { snsClient, queryFn: queryFn as never, enabled: true }
      )
    ).toEqual({ sent: false, skippedReason: 'USER_OPTED_OUT' });

    expect(
      await sendOptionalSmsNotification(
        { phone: null, message: 'Test', notificationType: 'TOKEN_BOOKED' },
        { snsClient, queryFn: queryFn as never, enabled: true }
      )
    ).toEqual({ sent: false, skippedReason: 'MISSING_OR_INVALID_PHONE' });

    expect(snsClient.send).not.toHaveBeenCalled();
    expect(queryFn).not.toHaveBeenCalled();
  });

  it('publishes directly to PhoneNumber and prevents concurrent/retry duplicates via DB claim', async () => {
    const claimed = new Set<string>();
    const queryFn = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('INSERT INTO sms_dispatch_log')) {
        const key = String(params?.[0]);
        if (claimed.has(key)) return { rows: [] };
        claimed.add(key);
        return { rows: [{ dedupe_key: key }] };
      }
      return { rows: [] };
    });

    const snsClient = { send: vi.fn().mockResolvedValue({ MessageId: 'sns-msg-1' }) };

    const [r1, r2] = await Promise.all([
      sendOptionalSmsNotification(
        {
          phone: '9876543210',
          message: 'Token #12 called',
          notificationType: 'TOKEN_CALLED',
          dedupeKey: 'token-12-called',
        },
        { snsClient, queryFn: queryFn as never, enabled: true }
      ),
      sendOptionalSmsNotification(
        {
          phone: '9876543210',
          message: 'Token #12 called',
          notificationType: 'TOKEN_CALLED',
          dedupeKey: 'token-12-called',
        },
        { snsClient, queryFn: queryFn as never, enabled: true }
      ),
    ]);

    expect([r1, r2]).toContainEqual({ sent: true, messageId: 'sns-msg-1' });
    expect([r1, r2]).toContainEqual({ sent: false, skippedReason: 'DUPLICATE_SUPPRESSED' });
    expect(snsClient.send).toHaveBeenCalledTimes(1);

    const publishCmd = snsClient.send.mock.calls[0][0] as {
      input: { PhoneNumber?: string; TopicArn?: string };
    };
    expect(publishCmd.input.PhoneNumber).toBe('+919876543210');
    expect(publishCmd.input.TopicArn).toBeUndefined();
  });

  it('handles SNS failure and DB failure gracefully without throwing', async () => {
    const queryFn = vi.fn().mockResolvedValue({ rows: [{ dedupe_key: 'k1' }] });
    const failingSns = { send: vi.fn().mockRejectedValue(new Error('SNS sandbox blocked')) };

    const snsFailRes = await sendOptionalSmsNotification(
      {
        phone: '9876543210',
        message: 'Token #12 booked',
        notificationType: 'TOKEN_BOOKED',
        dedupeKey: 'k1',
      },
      { snsClient: failingSns, queryFn: queryFn as never, enabled: true }
    );
    expect(snsFailRes).toEqual({ sent: false, skippedReason: 'SNS_PUBLISH_FAILED' });
    expect(queryFn).toHaveBeenCalledWith(
      expect.stringContaining("SET status = 'FAILED'"),
      ['k1']
    );

    const failingDb = vi.fn().mockRejectedValue(new Error('DB connection lost'));
    const dbFailRes = await sendOptionalSmsNotification(
      {
        phone: '9876543210',
        message: 'Token #12 booked',
        notificationType: 'TOKEN_BOOKED',
        dedupeKey: 'k2',
      },
      { snsClient: failingSns, queryFn: failingDb as never, enabled: true }
    );
    expect(dbFailRes).toEqual({ sent: false, skippedReason: 'DEDUPE_DB_ERROR' });
  });
});
