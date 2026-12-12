/** Backup Engine logs. Redact secrets. Never print passwords, tokens, or connection URIs. */

const SECRET =
  /\b(password|pgpassword|secret|token|bearer|service_role|apikey|backup\.key|authorization)=[^\s]*/gi;

export function redactSecrets(line) {
  return String(line ?? '').replace(SECRET, '<redacted>');
}

export function logStage(line) {
  console.log(`${new Date().toISOString()} ${redactSecrets(line)}`);
}

export function emitStage(input, message) {
  logStage(message);
  if (input && typeof input.onStage === 'function') input.onStage(String(message));
}
