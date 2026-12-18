# 01 — PostgREST hung SQL (proposal, do not apply to production)

**281 REJECTED 2026-12-18.** Production catalog diagnosis (calculated, not REST): anon 3s, authenticated 8s, authenticator 8s, lock_timeout 8s, service_role unset inherits authenticator 8s. Setting service_role to 60s would **increase** the effective API timeout and weaken protection. Production GUCs unchanged. See `PHASE-I-CLOSE.md`.


HTTP abort does **not** cancel PostgreSQL. Isolated PostgREST 12.2.3: after fetch abort, `pg_stat_activity` stayed `active` on `WITH pgrst_source …`. libpq `SET statement_timeout` **does** cancel (`57014`).

## Constraints

- Financial writes use `supabaseAdmin` → PostgREST **service_role**, not `authenticator`.
- Node command deadline is 20s; document worker 45s. A global 8s role timeout would abort legitimate document/SQL and mid-command financial transactions.
- `lock_timeout` at role level is **unsafe** for concurrent fee/income writes (false failure → unknown outcome; Phase I forbids auto-retry).
- Do not `ALTER ROLE service_role` / `authenticator` on production without Owner apply.

## Proposed isolated-then-prod design

1. **No `lock_timeout`.**
2. **Ceiling `statement_timeout` only**, above document budget, below unbounded hang:
   - Candidate: `60s` (`DOCUMENT_DEADLINE_MS` 45s + margin).
   - Scope: PostgREST sessions only. Prefer `SET LOCAL` in a `db-pre-request` function over a tight 8s `ALTER ROLE`.
   - `service_role` financial commands: cancel at 60s **rolls back** the in-flight statement (better than a stuck lock). API still returns unknown; UI must not auto-retry (already Phase I).
3. Keep existing function-level `SET statement_timeout = '8s'` on heavy owner observability RPC (`268_…`). Do not copy that 8s onto all commands.
4. Rollback:
   - `ALTER ROLE … RESET statement_timeout;`
   - drop pre-request function; clear `pgrst.db_pre_request`.

## Isolated proof (this machine, not production)

`ALTER ROLE postgres IN DATABASE nodexpro_resilience_00c SET statement_timeout = '500ms'` then PostgREST RPC `pg_sleep(8)` must fail and leave **zero** active sleep backends. A 50ms RPC must still succeed. Reset the role after the test.

## Not in this package

- `supabase/migrations` (no 280, no 03)
- Production `ALTER ROLE`
- Changing VAT / NI / Accounting Base SQL
