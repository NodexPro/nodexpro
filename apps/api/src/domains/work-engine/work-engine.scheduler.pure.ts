/**
 * Work Engine scheduler fairness (no I/O).
 * Lease fencing predicate lives in shared/platform-job-lease.pure.ts.
 */

export function rotateOrgIds(orgIds: string[], cursor: string | null | undefined): string[] {
  if (!orgIds.length || !cursor) return orgIds;
  const idx = orgIds.indexOf(cursor);
  if (idx < 0) return orgIds;
  return [...orgIds.slice(idx + 1), ...orgIds.slice(0, idx + 1)];
}
