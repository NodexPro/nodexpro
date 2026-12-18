# Phase I close — 2026-12-18

281 is **rejected**. Production `statement_timeout` / `lock_timeout` GUCs were **not** changed.

## Production timeout diagnosis (catalog, calculated)

Owner ran `docs/resilience/281-production-timeout-inspect.sql` in the Supabase SQL Editor. Values below come from `pg_roles.rolconfig`, `pg_db_role_setting`, and `pg_settings`. They are **calculated effective timeouts** under the PostgREST impersonation model (login as `authenticator`, then `SET ROLE`, then PostgREST 11.1+ `SET LOCAL` of the JWT role’s `ALTER ROLE SET`).

They are **not**:

- `SHOW statement_timeout` of the SQL Editor / `postgres` session
- an HTTP/REST probe of `current_setting('statement_timeout')` under a `service_role` JWT
- the isolated SET ROLE lab (`docs/resilience/281-set-role-timeout-isolated.json`) — that only proves PostgreSQL `SET ROLE` does not apply `ALTER ROLE SET`, while `SET LOCAL` does

| Role / GUC | Catalog value | Effective for API (calculated) |
| --- | --- | --- |
| `anon` | `statement_timeout = 3s` | 3s |
| `authenticated` | `statement_timeout = 8s` | 8s |
| `authenticator` | `statement_timeout = 8s` | 8s (PostgREST pool LOGIN) |
| `lock_timeout` | 8s | 8s (existing; 281 would not have touched it) |
| `service_role` | no own `statement_timeout` | **inherits authenticator 8s** |

No production REST measurement of the impersonated GUC was performed.

## Why 281 is rejected

281 keep-if-stricter: keep a role’s timeout when `0 < t ≤ 60s`, otherwise `SET 60s`.

- `authenticator` already 8s → would be **kept**
- `service_role` unset / 0 → would be **SET to 60s**
- PostgREST impersonated `SET LOCAL` would then apply 60s on `supabaseAdmin` (`service_role` JWT)

That **increases** the effective API timeout from 8s to 60s and **weakens** hung-SQL protection. Forbidden.

Rejected copy: `docs/resilience/281-rejected-statement-timeout-60s.sql`  
Not in `supabase/migrations`. Not in the 271 replay. Rollback exists only as history; 281 was never applied, so rollback must not run.

Isolated libpq/PostgREST cancel at 60s (`docs/resilience/01-statement-timeout-60s-isolated.json`) remains a **lab proof** that SQL cancel works. It is not a production change.

## Canonical migrations

- Isolated replay: **271 files**, 212 RLS, reproducible (`docs/resilience/00c-canonical-271-chain.json`)
- Git now includes historical **140–163** that were missing from git but present in Zentax
- Excluded from replay (kept on disk, not deleted): 168, 229, 230, 231, 257, 278, 280
- **281 rejected** (docs only)
- **RESILIENCE-03 / 280** untouched; receipts stay off git

## Client Operations (R1–R5) — in this ship

Core → Commands → Aggregate → UI. No design / VAT / NI / fee logic change.

1. Office status: `setLocalWorkspace(updated)` from the returned case
2. Annual `badge_class` from backend; UI renders the class string
3. Annual 409 attaches aggregate + `can_retry`; no extra GET
4. `can_retry` is backend-only; frontend allowlist removed
5. No optimistic received; toggle waits on the returned case

## Architecture Enforcer

Detector FPs fixed pointedly (`/\/commands\//`, presentational RULE_E skip, direct `apiJson|fetch` callee, endpoint map for `fn(clientId)`). Positive and negative detector tests. **`architecture-baseline.json` not modified.**

Remaining **6 NEW errors** are all Accounting Settings. They move to a **separate architecture stage**. Baseline is not expanded to hide them. See `docs/resilience/ae-accounting-settings-next-stage.md`.

## Gate for this SHA

| Surface | Ready | Note |
| --- | --- | --- |
| API | **YES** | R1–R5 + existing Phase I API. No 281. No 280. |
| Web | **YES** | R1–R5 UI. Accounting Settings tab unchanged. |
| Migration | **NO** | Do not apply 281, 280, 229–231, 257, 278. Production GUCs unchanged. |
| Accounting Settings AE | **deferred** | 6 errors, next stage, baseline untouched |

## Do not

- Apply 281 or change production `statement_timeout` / `lock_timeout`
- Apply RESILIENCE-03 / 280
- Update `architecture-baseline.json` to absorb the 6 Accounting Settings errors
- Stop production
