import { z } from 'zod';
import {
  processExpiredGraceToken,
  type GraceTimerOutcome,
} from '../services/graceTimer.js';
import { logger } from '../utils/logger.js';
import { uuidSchema } from '../validators/common.js';

const noShowInputSchema = z.object({
  tokenId: uuidSchema,
  queueId: uuidSchema,
});

export interface NoShowHandlerDeps {
  processExpiredGraceToken?: typeof processExpiredGraceToken;
}

/**
 * Step Functions task handler invoked after the grace-period Wait state.
 * Idempotently marks a token NO_SHOW only if still BOOKED and past grace_expires_at.
 */
export async function handler(
  event: unknown,
  deps: NoShowHandlerDeps = {}
): Promise<GraceTimerOutcome> {
  const raw =
    typeof event === 'object' && event !== null && 'detail' in event
      ? (event as { detail: unknown }).detail
      : event;

  const { tokenId, queueId } = noShowInputSchema.parse(raw);
  const fn = deps.processExpiredGraceToken ?? processExpiredGraceToken;

  const outcome = await fn(tokenId, queueId);
  logger.info('No-show timer task completed', {
    tokenId,
    queueId,
    markedNoShow: outcome.markedNoShow,
  });
  return outcome;
}
