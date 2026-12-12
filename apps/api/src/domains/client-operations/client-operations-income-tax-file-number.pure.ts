/**
 * תיק במס הכנסה — operational identifier, not the client's Core tax_id.
 * Store only when it differs from the primary ת.ז. / ח.פ. Keep leading zeros.
 */

export function normalizeIncomeTaxFileNumber(
  raw: string | null | undefined,
): string | null {
  const value = String(raw ?? '').trim();
  return value ? value : null;
}

export function resolveIncomeTaxFileNumberDisplay(input: {
  stored: string | null | undefined;
  clientTaxId: string | null | undefined;
}): string | null {
  return normalizeIncomeTaxFileNumber(input.stored) ?? normalizeIncomeTaxFileNumber(input.clientTaxId);
}

export function persistIncomeTaxFileNumber(input: {
  next: string | null | undefined;
  clientTaxId: string | null | undefined;
}): string | null {
  const next = normalizeIncomeTaxFileNumber(input.next);
  const primary = normalizeIncomeTaxFileNumber(input.clientTaxId);
  if (!next) return null;
  if (primary && next === primary) return null;
  return next;
}

export function shouldShowIncomeTaxFileNumberOnQuickProfile(input: {
  stored: string | null | undefined;
  clientTaxId: string | null | undefined;
}): boolean {
  const stored = normalizeIncomeTaxFileNumber(input.stored);
  if (!stored) return false;
  const primary = normalizeIncomeTaxFileNumber(input.clientTaxId);
  return stored !== primary;
}
