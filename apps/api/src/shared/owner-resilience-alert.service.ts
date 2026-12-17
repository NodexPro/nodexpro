/**
 * Direct Resend HTTPS for owner availability mail.
 * Independent of the client invite mailer and of PostgreSQL provider config.
 */

import { fetchWithDeadline } from './fetch-deadline.js';
import { DIAGNOSTIC_PROBE_DEADLINE_MS } from './resilience-deadlines.pure.js';
import {
  RESEND_EMAILS_URL,
  ownerAlertEmailPayload,
  resolveOwnerAlertFrom,
  resolveOwnerAlertTo,
  type OwnerAlertKind,
} from './owner-resilience-alert.pure.js';

export async function sendOwnerResilienceAlertEmail(input: {
  kind: Exclude<OwnerAlertKind, 'none'>;
  reasons: string[];
  recordedAt: string;
  details?: string;
  env?: NodeJS.ProcessEnv;
}): Promise<{ sent: boolean; skipped?: string }> {
  const env = input.env ?? process.env;
  const apiKey = String(env.RESEND_API_KEY ?? '').trim();
  const to = resolveOwnerAlertTo(env);
  const from = resolveOwnerAlertFrom(env);
  if (!apiKey) return { sent: false, skipped: 'RESEND_API_KEY' };
  if (!to) return { sent: false, skipped: 'PLATFORM_OWNER_EMAIL' };
  if (!from) return { sent: false, skipped: 'EMAIL_FROM' };
  const body = ownerAlertEmailPayload({
    kind: input.kind,
    to,
    from,
    reasons: input.reasons,
    recordedAt: input.recordedAt,
    details: input.details,
  });
  const res = await fetchWithDeadline(
    RESEND_EMAILS_URL,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    },
    DIAGNOSTIC_PROBE_DEADLINE_MS,
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`owner alert Resend failed: ${res.status} ${text.slice(0, 180)}`);
  }
  return { sent: true };
}
