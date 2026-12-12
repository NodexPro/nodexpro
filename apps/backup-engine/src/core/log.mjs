/** Backup Engine logs. Redact secrets. Never print passwords, tokens, or connection URIs. */

const SECRET =
  /\b(password|pgpassword|secret|token|bearer|service_role|apikey|backup\.key|authorization)=[^\s]*/gi;
const URI = /[a-z][a-z0-9+.-]*:\/\/[^\s]+/gi;

export function redactSecrets(line) {
  return String(line ?? '')
    .replace(URI, '<redacted-uri>')
    .replace(SECRET, '<redacted>');
}

/** Collapse pg_dump stderr for logs. Secrets and URIs already stripped. */
export function sanitizeDumpStderr(text, max = 400) {
  return redactSecrets(String(text ?? ''))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function logStage(line) {
  console.log(`${new Date().toISOString()} ${redactSecrets(line)}`);
}

export function emitStage(input, message) {
  logStage(message);
  if (input && typeof input.onStage === 'function') input.onStage(String(message));
}
