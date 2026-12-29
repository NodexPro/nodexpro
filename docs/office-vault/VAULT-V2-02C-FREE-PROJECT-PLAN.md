# VAULT-V2-02C — One isolated Supabase Free project (plan only)

**Status:** PLAN. Project not created. Production not touched.  
**Branch:** `office-vault-v2-02`  
**Replaces:** local Docker / PostgreSQL / WSL on this machine (all absent).

Owner creates **one** new Free-plan organization and **one** empty project. This agent does not create it, does not buy it, and does not use production keys.

## Why one hosted Free project can cover all five test surfaces

Hosted Supabase already includes the stack NodexPro actually calls:

| Surface | Uses | Same Free project? |
| --- | --- | --- |
| SQL IT | Postgres (`pg` client, FORCE RLS, `FOR UPDATE` quota) | YES, **session** connection (not transaction pooler) |
| API IT | GoTrue `auth.getUser` + PostgREST service_role | YES |
| CO / Vault UI | Local `apps/web` + local `apps/api` against that URL | YES |
| Tenant / device / catalog HTTP | Same API + Auth + 308 tables | YES |
| D5 Storage probe | Private bucket `vault-d5-probe`, synthetic bytes only | YES |

A raw local Postgres without GoTrue/PostgREST cannot run API or UI. A Free project can. Production project `ttysmceteiknzputejvc` remains forbidden.

## What the owner must create (and hand over)

New org **≠** production org. Empty project. No restore from production.

Env vars (isolated project only, never committed):

- `OFFICE_VAULT_IT_SUPABASE_URL` = `https://<isolated-ref>.supabase.co`
- `OFFICE_VAULT_IT_ANON_KEY`
- `OFFICE_VAULT_IT_SERVICE_ROLE_KEY`
- `OFFICE_VAULT_IT_DB_URL` = session-mode URI (`db.<ref>.supabase.co:5432`, not port 6543)
- `OFFICE_VAULT_D5_SUPABASE_URL` / `OFFICE_VAULT_D5_SERVICE_ROLE_KEY` = **same** URL/key
- `OFFICE_VAULT_D5_BUCKET` = `vault-d5-probe`

Refuse if the ref is `ttysmceteiknzputejvc`, or if the host is `onrender.com` / `nodexpro.com`.

Current SQL IT and preflight **reject every `supabase.co` host**. After the isolated ref is known, allowlist **that ref only**. Do not open all of `supabase.co`.

## Schema without production data — feasible, with gates

`public.users.auth_user_id` references `auth.users`. Hosted Free projects have `auth` and `storage`. Repo migrations do **not** copy client files.

Apply from this worktree, in filename order, **excluding 304–306** (they are not in the tree and stay forbidden):

1. `001` … `303`
2. `307_client_operations_vat_handling_revisions.sql`
3. `308_office_vault_v2_schema.sql`
4. `309_office_vault_v2_module_seed.sql`

Do not dump production. Do not restore-drill. Do not copy `file_assets` objects.

`300_owner_intake_fixture.sql` is a synthetic Platform Owner fixture in-repo (`owner_intake_fixture`). It is not a real office. Safe on the isolated project; keep it out of production.

Expected apply risks (stop and report, do not weaken BLL):

- Free-plan statement timeout on large RPCs — retry that file alone, do not skip.
- `pg_trgm` / `btree_gist` — normally present on hosted Postgres.
- `pg_stat_statements` — optional; observability RPCs already degrade if missing. Vault tests do not need it.
- SQL IT bootstrap uses `CREATE TABLE IF NOT EXISTS` stubs. On a **full** schema those no-op; inserts may fail extra `NOT NULL` columns. Then run SQL IT against the real tables, not stubs.

If apply of 001–307 fails, Vault 308/309 must not be declared verified. Partial schema is not NodexPro.

## Synthetic identities (no real clients)

Create only in the isolated project:

| Actor | Role | Purpose |
| --- | --- | --- |
| `vault-it-owner@example.invalid` | office `owner` | Archive enabled |
| `vault-it-admin@example.invalid` | `admin` | locked Archive |
| `vault-it-worker@example.invalid` | worker | locked Archive |
| Org A / Org B | two offices | cross-tenant catalog denial |
| Two clients + two tiny `file_assets` | synthetic PDF bytes | catalog completeness |
| Standalone org | `license_purpose=vault_standalone` | accounting modules `not_entitled` |

Auth users via isolated Auth Admin API → `ensureAppUser` path (`auth_user_id`). Passwords only in local env. No production emails. No real tax IDs.

Local processes only:

- `apps/api` with isolated `SUPABASE_*` (not `apps/web/.env` production URL)
- `apps/web` with isolated `VITE_SUPABASE_URL` / anon key
- Browser tests against `127.0.0.1`, never `www.nodexpro.com`

## Test order on that one project

1. Preflight: URL/ref ≠ production.  
2. Apply 001–303, 307, 308, 309.  
3. SQL IT with **session** DB URL (`NODEXPRO_SQL_IT=1`). Concurrent quota needs real row locks.  
4. Seed synthetic users/orgs/clients.  
5. API IT: enroll / refresh / reuse-revoke / installer unique / file-grant still `OFFICE_VAULT_FILE_GRANT_BLOCKED_D5`.  
6. Local CO UI: 1280/1366/1440/1920, HE/RU/EN, Owner/Admin/Worker.  
7. Performance: CO registry query count with vs without `office_vault_entry` (isolated only).  
8. D5 probe: `node scripts/office-vault-d5-storage-probe.mjs` on the same project, synthetic `probe/vault-d5-*.bin` only. HEAD/ETag/`storage_key` are not immutability proof.  
9. Pause or delete the project after the run.

## Free-plan limits (enough for this, not production-like load)

Typical Free: ~500 MB database, ~1 GB Storage, low MAU. Synthetic PDFs and two offices fit. Do not run production load tests.

## Still forbidden

- Production credentials and production Storage  
- Migrations 304–306  
- Seal reuse / production file-grant activation  
- Merge `main`, API/Web deploy, production migration  
- Purchases, V2-03, VAULT-01 release
