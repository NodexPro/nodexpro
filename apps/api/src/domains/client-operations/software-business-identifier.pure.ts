/**
 * Optional third-party software business identifier (מזהה עסק).
 * Opaque string: letters, digits, punctuation, leading zeros.
 * Independent of clients.tax_id / מספר עוסק. Not a credential.
 */

export const SOFTWARE_BUSINESS_IDENTIFIER_MAX_LENGTH = 200;

export function sanitizeSoftwareBusinessIdentifier(inputValue: string | null | undefined): string | null {
  const typed = String(inputValue ?? '').trim();
  return typed ? typed : null;
}
