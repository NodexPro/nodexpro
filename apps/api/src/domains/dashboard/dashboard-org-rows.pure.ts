/**
 * PostgREST page plan for org-scoped table scans.
 * Does not change row filters or business meaning — only request scheduling.
 */

export const DASHBOARD_ORG_ROW_PAGE = 500;

export function planOrgRowFollowUpPages(input: {
  pageSize: number;
  firstPageLength: number;
  totalCount: number | null;
}): { offsets: number[]; drainSequentially: boolean } {
  const page = input.pageSize;
  if (!(page > 0) || input.firstPageLength < page) {
    return { offsets: [], drainSequentially: false };
  }
  if (input.totalCount == null || input.totalCount < 0) {
    return { offsets: [page], drainSequentially: true };
  }
  const offsets: number[] = [];
  for (let from = page; from < input.totalCount; from += page) {
    offsets.push(from);
  }
  if (input.totalCount > 0 && input.totalCount % page === 0) {
    offsets.push(input.totalCount);
  }
  return { offsets, drainSequentially: false };
}
