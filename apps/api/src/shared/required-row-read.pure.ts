export type RequiredRowRead = 'found' | 'missing' | 'unavailable';

/** Technical read failure is not a confirmed missing row. Writes must not proceed. */
export function classifyRequiredRowRead(input: {
  data: unknown;
  error?: unknown;
}): RequiredRowRead {
  if (input.error != null) return 'unavailable';
  if (input.data == null) return 'missing';
  return 'found';
}
