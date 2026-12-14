export const DOCUMENT_PROCESSING_POLL_MIN_MS = 15_000;
export const DOCUMENT_PROCESSING_POLL_MAX_MS = 60_000;

/** Empty-queue backoff: 15s → 30s → 60s. Activity resets to 15s. */
export function nextDocumentProcessingIdleDelay(input: {
  empty: boolean;
  idleEmptyStreak: number;
  minMs?: number;
  maxMs?: number;
}): { delayMs: number; idleEmptyStreak: number } {
  const minMs = input.minMs ?? DOCUMENT_PROCESSING_POLL_MIN_MS;
  const maxMs = input.maxMs ?? DOCUMENT_PROCESSING_POLL_MAX_MS;
  if (!input.empty) {
    return { delayMs: minMs, idleEmptyStreak: 0 };
  }
  const idleEmptyStreak = input.idleEmptyStreak + 1;
  const factor = Math.min(idleEmptyStreak, 2);
  return {
    delayMs: Math.min(maxMs, minMs * 2 ** factor),
    idleEmptyStreak,
  };
}
