/**
 * Client third-party software usernames/passwords.
 * Empty password must not overwrite a stored secret.
 * A username that matches the office login email is still a valid client software identity
 * when the user typed it — never drop it on that coincidence.
 */

export function sanitizeClientSoftwareUsernameForSave(inputValue: string | null | undefined): string | null {
  const typed = String(inputValue ?? '').trim();
  return typed ? typed : null;
}

export function sanitizeSoftwareAccessWrite(input: {
  incomingUsername: string | null | undefined;
  incomingPassword: string | null | undefined;
  clearPassword?: boolean;
}): { username: string | null; password: string | null; clearPassword: boolean } {
  const username = sanitizeClientSoftwareUsernameForSave(input.incomingUsername);
  const passwordRaw = String(input.incomingPassword ?? '').trim();
  const clearPassword = Boolean(input.clearPassword) && !passwordRaw;
  return {
    username,
    password: passwordRaw ? passwordRaw : null,
    clearPassword,
  };
}
