# RESILIENCE RELEASE A — Phase I (00B, 00C, 01, 02)

Branch: `resilience-release-a` from `origin/main` `f20ad330`.  
No production migrate. No paid service. Office Vault not resumed. RESILIENCE-03 (receipts, nonce, `command_id`, migration 280) is **not** in this package.

## Gate

| Surface | Ready | Note |
| --- | --- | --- |
| API | **YES** | Liveness `/health`, readiness `/ready`, deadlines, circuit, bulkhead, backpressure, background yield, Auth 503 vs 401, financial timeout = unknown / no auto-retry, R2 diagnostics client, Web probe |
| Web | **YES** | No financial auto-retry including 401; single-flight refresh; BroadcastChannel; 503 does not logout. No `command_id` injection |
| Migration | **NO** | No production SQL. **281 rejected** (would raise service_role 8s→60s). Forbidden: 281, 280, 229–231, 257, 278. 140–163 restored in git only |
| Infrastructure | **YES** (Owner) | R2 + Render env + GitHub Resend secrets set. Docker/PostgREST SQL cancel still unproven |

## Stage status

| Stage | Code | Live | Remaining |
| --- | --- | --- | --- |
| **00B Independent monitoring** | YES | After API + workflow deploy | R2, Render env, and GitHub Resend secrets are set |
| **00C Migrations** | YES | n/a | Inventory complete. Do not apply historical files. Empty cluster is not a reproducer (`uuid-ossp` + missing 140–160) |
| **01 API / PostgreSQL stability** | YES | After API deploy | Isolated 60s cancel proven in lab. Production already 8s on authenticator; **281 rejected**. Do not ALTER ROLE |
| **02 Auth / MFA** | YES | After API+Web deploy | Keep fail-closed, revocation, tenant isolation, RBAC. No further Owner action |

## Closed in this package

1. **00B.** Samples persist with SigV4 PUT to `DIAGNOSTICS_R2_*` only. Backup bucket and reused backup keys are rejected. Missing env → history `unavailable`, one error log. No JSONL / `%TEMP%` / API disk / PostgreSQL history. API probes public Web (`DIAGNOSTICS_WEB_URL` or first CORS origin) and GoTrue `/auth/v1/health`. Owner accident/recovery mail is Resend HTTPS (`api.resend.com`) using existing `RESEND_API_KEY` / `PLATFORM_OWNER_EMAIL` / `RESILIENCE_ALERT_FROM` — not `EMAIL_FROM`, not client invite code, not PostgreSQL. GitHub Actions `resilience-availability.yml` probes Web + `/health` + `/ready` every 10 minutes and emails the owner even when the API is dead. Accident once, recovery once, no stay-down spam.
2. **00C.** Git 249 files vs Zentax 277. Missing 140–160 in git are **not** lost (present only in Zentax). Duplicate **141** files are different SQL. Raw SHA mismatches are almost all CRLF. Semantic remainder: `205` (trailing newline), `235` (git has extra historical-sheet SQL), `259` (Zentax wraps `BEGIN`/`COMMIT`). Isolated empty PG 17.12 cannot replay `001_core_schema.sql` without `uuid-ossp`. Do not replay the git chain onto production. Migration 280 is not in `supabase/migrations`.
3. **01.** Deadlines from RESILIENCE-00 measurements. Circuit open → half-open → closed. Admission `floor(12 / RESILIENCE_API_INSTANCE_COUNT)` (one instance: global 12 / tenant 6 / background 1–2). Queue 8 / 1s then reject. `/internal/` uses the background bulkhead. Document worker and Work Engine scheduler skip ticks when the circuit is open or background slots are full. HTTP abort is **not** PostgreSQL cancel. Financial POST timeout after write start → `COMMAND_OUTCOME_UNKNOWN`, `retry_safe: false`. Web never re-POSTs fees/payroll/income/accounting-base/payments/billing, including 401. `/health` is liveness (no DB). `/ready` is bounded PG (+ circuit). Scheduler probes `/ready`, 404 → `/health`.
4. **02.** Live GoTrue `getUser` every request. Infra / PG lookup / MFA facts → 503 `AUTH_UNAVAILABLE` / `USER_LOOKUP_UNAVAILABLE` / `MFA_FACTS_UNAVAILABLE`, not 401. Web does not clear the session on 503/429/504 or those codes. Refresh is single-flight + BroadcastChannel; waiters do not require `navigator.locks`. Unknown MFA enrollment fails closed for protected operations. Platform Owner cannot run in tenant RBAC.

## Remaining blockers (Owner)

1. **281 rejected.** Production catalog (calculated, not REST): anon 3s, authenticated 8s, authenticator 8s, lock_timeout 8s, service_role inherits authenticator 8s. Do **not** apply 281. See `docs/resilience/PHASE-I-CLOSE.md`.
2. **Git 271-file chain** is documented and isolated-replayed. Do not replay onto production. Do not apply 280 / 229–231 / 257 / 278.
3. **Multi-instance.** Set `RESILIENCE_API_INSTANCE_COUNT` to the Render replica count if replicas > 1.
4. **Accounting Settings AE (6 NEW errors)** — next architecture stage, baseline unchanged.

## Phase I SQL

**None.** Do not apply 281, 280, 229–231, 257, 278, or `optional-280-do-not-apply.sql`. Production GUCs unchanged.

## Deployment / rollback

Forward (do not skip scheduler vs API):

1. Owner: R2, Render env, and GitHub Resend secrets are already set.
2. Merge/deploy **GitHub Actions** (`work-engine-scheduler.yml` and `resilience-availability.yml`) **before or together with** API. Never leave old scheduler + new API.
3. Deploy **API**. Render health check remains `GET /api/v1/health`. Confirm `GET /api/v1/ready` is 200 with DB up and 503 with DB down / circuit open.
4. Deploy **Web**.
5. Smoke: login; temporary 503 does not logout; fees/income save is **not** auto-retried; `/health` 200; `/ready` 200; availability workflow is allowed to run.

Compatibility:

| First | Second | Result |
| --- | --- | --- |
| Old Web | New API | Extra 401 retry of financial POST remains (old Web). 503 is not logout. Prefer Web with API |
| New Web | Old API | No `command_id`. Financial POST is not retried. Safe |
| New scheduler | Old API | `/ready` 404 → `/health` (old health still hits DB). Safe |
| Old scheduler | New API | `/health` is liveness 200 while DB is down → scheduler POST. **Unsafe** |

Rollback:

1. Web previous SHA (restores 401 retry of financial POST).
2. API previous SHA (`/health` may hit DB again — pair with old scheduler).
3. Scheduler previous SHA if API rolled back.
4. Leave R2 bucket in place; unused objects are harmless.

## Tests (Phase I composition + needed regressions)

Baseline TAP comparison vs `f20ad330` was already accepted. This pass checks RELEASE A composition only.

See the gate reply for the latest unit/tsc results after the 03 unwire.
