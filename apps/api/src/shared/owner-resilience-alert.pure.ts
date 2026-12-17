/**
 * Owner accident/recovery email. Independent of PostgreSQL and of client mail.
 * GitHub Actions mirrors the same transition rules.
 */

export type OwnerAlertKind = 'accident' | 'recovery' | 'none';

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
  EMAIL_FROM?: string;
  INVITE_FROM_EMAIL?: string;
  APP_NAME?: string;
}): string | null {
  const raw = String(env.EMAIL_FROM ?? env.INVITE_FROM_EMAIL ?? '').trim();
  if (!raw) return null;
  if (raw.includes('<')) return raw;
  const name = String(env.APP_NAME ?? 'NodexPro').trim() || 'NodexPro';
  return `${name} <${raw}>`;
}

export function resolveOwnerAlertTo(env: { PLATFORM_OWNER_EMAIL?: string }): string | null {
  const to = String(env.PLATFORM_OWNER_EMAIL ?? '').trim().toLowerCase();
  if (!to || !to.includes('@')) return null;
  return to;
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
  const subject = accident
    ? `[NodexPro] Accident: ${reasons}`
    : `[NodexPro] Recovered: ${reasons}`;
  const lines = [
    accident ? 'NodexPro availability accident.' : 'NodexPro availability recovered.',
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
