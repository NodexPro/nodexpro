/**
 * Owner accident/recovery email. Independent of PostgreSQL and of client mail.
 * GitHub Actions mirrors the same transition rules.
 */

import { createHash } from 'node:crypto';

export type OwnerAlertKind = 'accident' | 'recovery' | 'digest' | 'none';

export type OwnerAlertTransitionInput = {
  down: boolean;
  previousDown: boolean | null;
  lastKind: OwnerAlertKind | null;
  lastAt: number | null;
  now: number;
  minIntervalMs: number;
};

export function statusesAreDown(statuses: Array<string | null | undefined>): boolean {
  return statuses.some((status) => status === 'down');
}

/**
 * Accident on first-seen-down and on ok→down. Recovery on down→ok.
 * Stay-down does not re-mail. Accidents within minInterval after any mail are suppressed.
 * Recovery is never suppressed: the owner must know the outage ended.
 * First-seen-ok (boot / new cache) does not send recovery.
 */
export function decideOwnerAlertTransition(input: OwnerAlertTransitionInput): OwnerAlertKind {
  let raw: OwnerAlertKind = 'none';
  if (input.previousDown == null) {
    raw = input.down ? 'accident' : 'none';
  } else if (input.down && !input.previousDown) {
    raw = 'accident';
  } else if (!input.down && input.previousDown) {
    raw = 'recovery';
  }
  if (raw === 'none') return 'none';
  if (raw === 'recovery') return 'recovery';
  if (
    input.lastKind === 'accident' &&
    input.lastAt != null &&
    input.now - input.lastAt < input.minIntervalMs
  ) {
    return 'none';
  }
  return 'accident';
}

export function resolveOwnerAlertFrom(env: {
  RESILIENCE_ALERT_FROM?: string;
  APP_NAME?: string;
}): string | null {
  const raw = String(env.RESILIENCE_ALERT_FROM ?? '').trim();
  if (!raw || !raw.includes('@')) return null;
  if (raw.includes('<')) return raw;
  const name = String(env.APP_NAME ?? 'NodexPro').trim() || 'NodexPro';
  return `${name} <${raw}>`;
}

export function resolveOwnerAlertTo(env: { PLATFORM_OWNER_EMAIL?: string }): string | null {
  const to = String(env.PLATFORM_OWNER_EMAIL ?? '').trim().toLowerCase();
  if (!to || !to.includes('@')) return null;
  return to;
}

/** Resend documents POST /emails success as `{ id: uuid }`. Anything else is not a send. */
export const RESEND_EMAIL_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const OWNER_ALERT_MAX_SEND_ATTEMPTS = 3;
export const OWNER_ALERT_IN_PROCESS_ATTEMPTS = 3;

export function isValidResendEmailId(id: unknown): id is string {
  return typeof id === 'string' && RESEND_EMAIL_ID_RE.test(id.trim());
}

export type ResendSendParse = {
  sent: boolean;
  id: string | null;
  retryable: boolean;
  errorName: string | null;
};

export function parseResendSendResponse(status: number, bodyText: string): ResendSendParse {
  let parsed: unknown = null;
  try {
    parsed = bodyText ? JSON.parse(bodyText) : null;
  } catch {
    parsed = null;
  }
  const obj = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  const id = isValidResendEmailId(obj.id) ? String(obj.id).trim() : null;
  const sent = ((status >= 200 && status < 300) || status === 409) && id != null;
  const retryable =
    !sent && (status === 0 || status === 408 || status === 429 || status >= 500);
  let errorName = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : null;
  if (!sent && !errorName && classifyResendResponseBody(status, '', bodyText) === 'html') {
    errorName = 'edge_block';
  }
  return { sent, id, retryable, errorName };
}

export type OwnerAlertPendingKind = Exclude<OwnerAlertKind, 'none'>;

export type OwnerAlertDispatchState = {
  pendingKind: OwnerAlertPendingKind | null;
  pendingAttempts: number;
  lastKind: OwnerAlertKind | null;
  lastAt: number | null;
};

/**
 * New transition always sends (attempt counter resets). Stay-none retries a
 * pending unsent kind up to OWNER_ALERT_MAX_SEND_ATTEMPTS. Does not mark sent.
 */
export function planOwnerAlertSend(input: {
  kind: OwnerAlertKind;
  pendingKind: OwnerAlertPendingKind | null;
  pendingAttempts: number;
}): {
  toSend: OwnerAlertPendingKind | null;
  pendingKind: OwnerAlertPendingKind | null;
  pendingAttempts: number;
} {
  if (input.kind !== 'none') {
    return { toSend: input.kind, pendingKind: input.kind, pendingAttempts: 0 };
  }
  if (input.pendingKind && input.pendingAttempts < OWNER_ALERT_MAX_SEND_ATTEMPTS) {
    return {
      toSend: input.pendingKind,
      pendingKind: input.pendingKind,
      pendingAttempts: input.pendingAttempts,
    };
  }
  return {
    toSend: null,
    pendingKind: input.pendingKind && input.pendingAttempts < OWNER_ALERT_MAX_SEND_ATTEMPTS ? input.pendingKind : null,
    pendingAttempts: input.pendingAttempts,
  };
}

/** Persist lastKind/lastAt only after a real Resend id. Failed send is not “sent”. */
export function applyOwnerAlertSendResult(input: {
  pendingKind: OwnerAlertPendingKind | null;
  pendingAttempts: number;
  lastKind: OwnerAlertKind | null;
  lastAt: number | null;
  toSend: OwnerAlertPendingKind | null;
  sent: boolean;
  now: number;
}): OwnerAlertDispatchState {
  if (!input.toSend) {
    return {
      pendingKind: input.pendingKind,
      pendingAttempts: input.pendingAttempts,
      lastKind: input.lastKind,
      lastAt: input.lastAt,
    };
  }
  if (input.sent) {
    return {
      pendingKind: null,
      pendingAttempts: 0,
      lastKind: input.toSend,
      lastAt: input.now,
    };
  }
  const attempts = input.pendingAttempts + 1;
  const giveUp = attempts >= OWNER_ALERT_MAX_SEND_ATTEMPTS;
  return {
    pendingKind: giveUp ? null : input.toSend,
    pendingAttempts: attempts,
    lastKind: input.lastKind,
    lastAt: input.lastAt,
  };
}

export function ownerAlertEmailPayload(input: {
  kind: Exclude<OwnerAlertKind, 'none'>;
  to: string;
  from: string;
  reasons: string[];
  recordedAt: string;
  details?: string;
}): { from: string; to: string[]; subject: string; text: string } {
  const reasons = input.reasons.filter(Boolean).join(', ') || 'unspecified';
  const accident = input.kind === 'accident';
  const digest = input.kind === 'digest';
  const subject = accident
    ? `[NodexPro] Accident: ${reasons}`
    : digest
      ? `[NodexPro] Daily availability digest`
      : `[NodexPro] Recovered: ${reasons}`;
  const lines = [
    accident
      ? 'NodexPro availability accident.'
      : digest
        ? 'NodexPro daily availability digest for non-critical deviations.'
        : 'NodexPro availability recovered.',
    '',
    `Time: ${input.recordedAt}`,
    `Components: ${reasons}`,
  ];
  if (input.details?.trim()) {
    lines.push('', input.details.trim());
  }
  lines.push('', 'This message is sent only to the platform owner. It is not a client email.');
  return {
    from: input.from,
    to: [input.to],
    subject,
    text: lines.join('\n'),
  };
}

export const RESEND_EMAILS_URL = 'https://api.resend.com/emails';

/** Stable UUID for Resend Idempotency-Key. Same logical alert → same key across retries. */
export function ownerAlertIdempotencyKey(input: {
  kind: Exclude<OwnerAlertKind, 'none'>;
  recordedAt: string;
  to: string;
  reasons: string[];
}): string {
  const payload = [input.kind, input.recordedAt, input.to.toLowerCase(), ...input.reasons.map((r) => r.trim()).filter(Boolean).sort()].join('|');
  const hex = createHash('sha256').update(payload).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Same family as the official `resend` Node SDK (`resend-node:<version>`). Python-urllib is blocked at the edge. */
export const RESEND_HTTP_USER_AGENT = 'resend-node:6.34.1';

export function classifyResendResponseBody(status: number, contentType: string, bodyText: string): 'json' | 'html' | 'empty' | 'other' {
  const raw = String(bodyText ?? '');
  const ct = String(contentType ?? '').toLowerCase();
  if (!raw.trim()) return 'empty';
  if (ct.includes('json') || raw.trimStart().startsWith('{')) return 'json';
  const low = raw.slice(0, 400).toLowerCase();
  if (ct.includes('html') || low.includes('<html') || low.includes('<!doctype') || low.includes('cloudflare')) {
    return 'html';
  }
  if (status === 403 && !raw.trim().startsWith('{')) return 'html';
  return 'other';
}
