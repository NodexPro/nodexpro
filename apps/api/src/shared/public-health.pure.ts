/**
 * Public liveness payload. Render / GitHub Actions / monitors use HTTP status.
 * Body must not include deploy SHA, DB labels, PDF engine, hosts, or secrets.
 */

export type PublicHealthBody = { ok: boolean };

export function publicHealthResponse(dbOk: boolean): { status: 200 | 503; body: PublicHealthBody } {
  return { status: dbOk ? 200 : 503, body: { ok: dbOk } };
}
