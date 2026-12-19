/**
 * Direct Resend HTTPS for owner availability mail.
 * Independent of the client invite mailer and of PostgreSQL provider config.
 * Success is HTTP 2xx plus a valid Resend email id. Curl/fetch transport OK is not enough.
 */

import { fetchWithDeadline } from './fetch-deadline.js';
import { DIAGNOSTIC_PROBE_DEADLINE_MS, jitteredBackoffMs } from './resilience-deadlines.pure.js';
import {
  OWNER_ALERT_IN_PROCESS_ATTEMPTS,
  RESEND_EMAILS_URL,
  RESEND_HTTP_USER_AGENT,
  ownerAlertEmailPayload,
  ownerAlertIdempotencyKey,
  parseResendSendResponse,
  resolveOwnerAlertFrom,
  resolveOwnerAlertTo,
  type OwnerAlertKind,
} from './owner-resilience-alert.pure.js';

function redactResendError(text: string): string {
  return text
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/[\w.+-]+@[\w.-]+/g, '[email]')
    .slice(0, 180);
}

export async function sendOwnerResilienceAlertEmail(input: {
  kind: Exclude<OwnerAlertKind, 'none'>;
  reasons: string[];
  recordedAt: string;
  details?: string;
  env?: NodeJS.ProcessEnv;
  sleep?: (ms: number) => Promise<void>;
  endpoint?: string;
  deadlineMs?: number;
}): Promise<{ sent: boolean; skipped?: string; id?: string }> {
  const env = input.env ?? process.env;
  const apiKey = String(env.RESEND_API_KEY ?? '').trim();
  const to = resolveOwnerAlertTo(env);
  const from = resolveOwnerAlertFrom(env);
  if (!apiKey) return { sent: false, skipped: 'RESEND_API_KEY' };
  if (!to) return { sent: false, skipped: 'PLATFORM_OWNER_EMAIL' };
  if (!from) return { sent: false, skipped: 'RESILIENCE_ALERT_FROM' };
  const body = ownerAlertEmailPayload({
    kind: input.kind,
    to,
    from,
    reasons: input.reasons,
    recordedAt: input.recordedAt,
    details: input.details,
  });
  const sleep = input.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const idempotencyKey = ownerAlertIdempotencyKey({
    kind: input.kind,
    recordedAt: input.recordedAt,
    to,
    reasons: input.reasons,
  });
  let lastError = 'owner alert Resend failed';
  for (let attempt = 0; attempt < OWNER_ALERT_IN_PROCESS_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      await sleep(jitteredBackoffMs(attempt - 1, 200, 800));
    }
    try {
      const res = await fetchWithDeadline(
        input.endpoint ?? RESEND_EMAILS_URL,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${apiKey}`,
            'content-type': 'application/json',
            accept: 'application/json',
            'user-agent': RESEND_HTTP_USER_AGENT,
            'Idempotency-Key': idempotencyKey,
          },
          body: JSON.stringify(body),
        },
        input.deadlineMs ?? DIAGNOSTIC_PROBE_DEADLINE_MS,
      );
      const text = await res.text().catch(() => '');
      const parsed = parseResendSendResponse(res.status, text);
      if (parsed.sent && parsed.id) {
        return { sent: true, id: parsed.id };
      }
      lastError = `owner alert Resend failed: ${res.status} ${redactResendError(text)}`;
      if (!parsed.retryable) {
        throw new Error(lastError);
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('owner alert Resend failed')) {
        throw error;
      }
      lastError = `owner alert Resend failed: ${error instanceof Error ? error.name : 'error'}`;
      if (attempt >= OWNER_ALERT_IN_PROCESS_ATTEMPTS - 1) {
        throw new Error(lastError);
      }
    }
  }
  throw new Error(lastError);
}
