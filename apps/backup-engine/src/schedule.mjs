export function parseDailyAt(value) {
  const raw = String(value ?? '').trim();
  const match = raw.match(/^([01]\d|2[0-3]):([0-5]\d)/);
  if (!match) return null;
  return `${match[1]}:${match[2]}`;
}

export function isDailyBackupDue(input) {
  const dailyAt = parseDailyAt(input.dailyAt) ?? '02:30';
  const [hour, minute] = dailyAt.split(':').map((part) => Number(part));
  const now = input.now instanceof Date ? input.now : new Date(input.now);
  const offsetMin = Number(input.timezoneOffsetMinutes ?? 120);
  const localMs = now.getTime() + offsetMin * 60_000;
  const local = new Date(localMs);
  const windowStart = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour, minute, 0, 0);
  if (localMs < windowStart) return false;
  if (!input.lastCompleteAt) return true;
  const last = Date.parse(input.lastCompleteAt);
  if (!Number.isFinite(last)) return true;
  const lastLocal = last + offsetMin * 60_000;
  return lastLocal < windowStart;
}

export function isBackupMissed(input) {
  const maxAgeMs = Number(input.maxAgeMs ?? 36 * 60 * 60 * 1000);
  const now = input.now instanceof Date ? input.now.getTime() : Number(input.now);
  if (!input.lastCompleteAt) return false;
  const last = Date.parse(input.lastCompleteAt);
  if (!Number.isFinite(last)) return false;
  return now - last > maxAgeMs;
}

export function decideRenderCronTrigger(input) {
  if (input.activeRun) return 'queue_only';
  if (input.wantImmediate) return 'trigger';
  return 'queue_only';
}
