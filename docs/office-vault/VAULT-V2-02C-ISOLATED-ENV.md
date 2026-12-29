# VAULT-V2-02C — Isolated environment inventory (this machine)

**Date:** 29.12.2026  
**Worktree:** `C:\Users\hatoo\AppData\Local\Temp\nx-ov-v2-02`  
**Commit:** `e32f50bb8ed5d7aa58d378c8e998393110e4df77`  
**Branch:** `office-vault-v2-02`

This is an inventory, not an architecture audit. Production was not touched.

## What this machine has

| Component | Result |
| --- | --- |
| Docker / Docker Desktop | **ABSENT** (no `docker.exe`, no Docker service, no WSL) |
| PostgreSQL server | **ABSENT** (no `psql`, no listen on `5432` / `55434`) |
| Supabase CLI | **ABSENT** |
| WSL | **NOT INSTALLED** |
| Local API `.env` | **ABSENT** (`apps/api/.env` not present) |
| `apps/web/.env` | Present and points at production ref `ttysmceteiknzputejvc` — **must not be used** for Vault tests |

Preflight: `node scripts/office-vault-isolated-env-preflight.mjs`

## Compatibility: one PostgreSQL is not a NodexPro environment

| Surface | Minimum stack | One raw Postgres enough? |
| --- | --- | --- |
| SQL IT (`office-vault-sql-it.spec.ts`) | localhost Postgres 14+ + stub Core/CO tables + 308/309 | **YES** (direct `pg` client) |
| API IT (commands, auth, aggregates) | GoTrue (`auth.getUser` every request) + PostgREST + `SUPABASE_URL` / anon / service_role + Core schema | **NO** |
| Client Operations browser | Local web + local API + Auth + CO aggregates | **NO** |
| Device session / refresh reuse over HTTP | API + Auth + vault tables | **NO** |
| Performance of CO registry + `office_vault_entry` | Same as CO browser, plus query logging | **NO** |
| D5 Storage | Separate Free Supabase project, synthetic objects | **NO** (owner-provided cloud project) |

`apps/api` does not query Postgres with `pg` for product reads. `supabaseAdmin` is a service-role PostgREST client (BYPASSRLS). Tenant isolation for those calls is command `organization_id` scoping. Auth is live GoTrue. Therefore applying 308–309 to an empty local cluster does **not** make a runnable API.

SQL IT bootstraps stub `organizations` / `users` / `clients` / `file_assets` so 308 can be applied without a NodexPro dump. That path verifies SQL, FORCE RLS, concurrent quota, and catalog tenant filtering only.

## Forbidden

- Production Supabase (`ttysmceteiknzputejvc`)
- Production API (`nodexpro.onrender.com`)
- Copying client documents or production dumps
- Migrations **304–306**
- Production file-grant / seal reuse
- Infrastructure purchases (no Docker Desktop / no cloud project from this agent)

Preferred next environment (no Docker on this PC): one owner-created isolated Supabase Free project — `VAULT-V2-02C-FREE-PROJECT-PLAN.md`. SQL IT / preflight still refuse all `supabase.co` until that project ref is allowlisted and is not `ttysmceteiknzputejvc`.

## When Docker + Postgres exist on a later machine

1. Create database `nodexpro_office_vault_v2` only.  
2. Run `node scripts/office-vault-isolated-env-preflight.mjs` — must exit 0 and must not mention production.  
3. `NODEXPRO_SQL_IT=1 NODEXPRO_SQL_IT_URL=postgres://postgres@127.0.0.1:55434/nodexpro_office_vault_v2`  
4. Apply **308 then 309** inside the SQL IT (it bootstraps stubs first).  
5. Full API/CO browser still needs `supabase start` (GoTrue + PostgREST) on that same cluster — not started here because Docker is absent.  
6. D5 remains a **separate** owner-created Free Storage project.
