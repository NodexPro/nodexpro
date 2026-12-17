/**
 * Public liveness / readiness payloads. Render, GitHub Actions, and monitors
 * use HTTP status. Body must not include deploy SHA, DB labels, PDF engine,
 * hosts, or secrets.
 */

export type PublicHealthBody = { ok: boolean };

export function publicHealthResponse(ok: boolean): { status: 200 | 503; body: PublicHealthBody } {
  return { status: ok ? 200 : 503, body: { ok } };
}

/** Process is up. Must not touch PostgreSQL, Auth, or Storage. */
export function publicLivenessResponse(): { status: 200; body: PublicHealthBody } {
  return { status: 200, body: { ok: true } };
}

/** Data plane is accepting work. 503 when PostgreSQL probe fails or circuit is open. */
export function publicReadinessResponse(ready: boolean): { status: 200 | 503; body: PublicHealthBody } {
  return publicHealthResponse(ready);
}

export function schedulerShouldPost(input: {
  livenessOk: boolean;
  readinessOk: boolean;
}): boolean {
  return input.livenessOk && input.readinessOk;
}
