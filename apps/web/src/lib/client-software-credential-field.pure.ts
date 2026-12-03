/**
 * Client software credential fields (income/expense third-party logins).
 * Presentation + autofill guards only — not domain truth.
 * Never drop a typed username because it matches the office login email.
 */

export const CLIENT_SOFTWARE_USERNAME_KEYS = [
  'income_user_code',
  'expense_software_username',
  'expense_system_username',
  'income_system_username',
] as const;

export const CLIENT_SOFTWARE_SECRET_KEYS = [
  'income_password',
  'expense_software_password',
  'expense_system_password',
  'income_system_password',
] as const;

export type ClientSoftwareUsernameKey = (typeof CLIENT_SOFTWARE_USERNAME_KEYS)[number];
export type ClientSoftwareSecretKey = (typeof CLIENT_SOFTWARE_SECRET_KEYS)[number];

export function isClientSoftwareUsernameKey(key: string): key is ClientSoftwareUsernameKey {
  return (CLIENT_SOFTWARE_USERNAME_KEYS as readonly string[]).includes(key);
}

export function isClientSoftwareSecretKey(key: string): key is ClientSoftwareSecretKey {
  return (CLIENT_SOFTWARE_SECRET_KEYS as readonly string[]).includes(key);
}

export function sanitizeClientSoftwareUsernameForSave(inputValue: string | null | undefined): string | null {
  const typed = String(inputValue ?? '').trim();
  return typed ? typed : null;
}

export function clientSoftwareCredentialInputName(input: {
  clientId: string;
  fieldKey: string;
}): string {
  const clientId = String(input.clientId ?? '').trim() || 'client';
  const fieldKey = String(input.fieldKey ?? '').trim() || 'field';
  return `nx-co-sw-${clientId}-${fieldKey}`;
}

export function clientSoftwareCredentialAutoComplete(kind: 'username' | 'secret'): string {
  return kind === 'secret' ? 'new-password' : 'off';
}

/** Client software fields stay display-only until the accountant explicitly opens them. */
export function shouldMountSoftwareCredentialInput(editing: boolean): boolean {
  return editing === true;
}

export function clientSoftwareSecretClearKey(fieldKey: string): string {
  return `${String(fieldKey ?? '').trim()}_clear`;
}

export type CredentialInputOrigin = 'explicit' | 'autofill';

const EXPLICIT_INPUT_TYPES = new Set([
  'insertText',
  'insertFromPaste',
  'insertFromDrop',
  'insertFromYank',
  'insertCompositionText',
  'insertFromComposition',
  'insertLineBreak',
  'insertParagraph',
  'deleteContent',
  'deleteContentBackward',
  'deleteContentForward',
  'deleteByCut',
  'deleteByDrag',
  'deleteWordBackward',
  'deleteWordForward',
  'deleteSoftLineBackward',
  'deleteSoftLineForward',
  'deleteHardLineBackward',
  'deleteHardLineForward',
]);

/** Chrome/Safari password-manager fill often uses insertReplacementText or an empty inputType. */
const AUTOFILL_INPUT_TYPES = new Set(['insertReplacementText', 'insertFromAutoFill']);

export function classifyCredentialInputEvent(input: {
  inputType: string | null | undefined;
  hadRecentExplicitGesture: boolean;
  webkitAutofillAnimation: boolean;
}): CredentialInputOrigin {
  if (input.webkitAutofillAnimation) return 'autofill';
  const inputType = String(input.inputType ?? '').trim();
  if (input.hadRecentExplicitGesture && (!inputType || EXPLICIT_INPUT_TYPES.has(inputType))) {
    return 'explicit';
  }
  if (EXPLICIT_INPUT_TYPES.has(inputType)) return 'explicit';
  if (AUTOFILL_INPUT_TYPES.has(inputType)) return 'autofill';
  if (!inputType) return 'autofill';
  return 'autofill';
}

export function shouldAcceptCredentialDraft(origin: CredentialInputOrigin): boolean {
  return origin === 'explicit';
}

export function isWebkitAutofillAnimationName(name: string | null | undefined): boolean {
  const n = String(name ?? '').toLowerCase();
  return n.includes('nx-co-autofill-start') || n.includes('onautofillstart');
}
