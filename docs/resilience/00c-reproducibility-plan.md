# 00C — full schema reproducibility (prepared, not applied)

Canonical SQL: Zentax `supabase/migrations`. Git is incomplete. Production must not receive this chain.

## Gaps (measured)

1. Isolated portable Postgres 17.12 (`NodexPro/tools/pg17`) has `pgcrypto` and **no** `uuid-ossp.control`. `001_core_schema.sql` starts with `create extension if not exists "uuid-ossp"` and stops.
2. Git is missing Zentax-only files 140–160 plus 163, 229–231, 257, 278 (see `00c-schema-integrity.json`).
3. `001` also references `auth.users` (Supabase Auth schema). Empty cluster replay needs Auth schema **before** 001, after uuid-ossp.
4. Hash mismatches are mostly CRLF. Semantic diffs to keep until Owner chooses Zentax bytes: `205`, `235`, `259`.
5. Zentax has duplicate numeric prefixes (062, 068, 098, 110, 141). Apply by filename sort as Zentax stores them; do not invent a new numbering.

## Solution (isolated only)

1. **uuid-ossp:** install isolated shim into the tools Postgres `share/extension` (`scripts/resilience-00c-install-uuid-ossp-shim.mjs`). Canonical 001 is unchanged. Not a product migration. Not production.
2. **Auth schema:** isolated apply must create a minimal `auth.users(id uuid primary key)` (and any Auth objects later files require) **or** replay against a local Supabase Auth dump. Do not point at production Auth.
3. **Git gap:** `scripts/resilience-00c-sync-from-zentax.mjs` with `NODEXPRO_00C_SYNC=1` copies *missing filenames* from Zentax into git. Skips `280` / `financial_command_receipts`. Does not overwrite semantic mismatches.
4. **Replay:** `scripts/resilience-00c-isolated-apply.mjs` against `127.0.0.1:55434` only, after (1)+(2)+(3). Success criterion: `reproducible: true` on the isolated database. Never production, never Render, never Supabase cloud.
5. **Owner gate before git commit of copied SQL:** review `00c-sync-from-zentax.json`. Semantic 205/235/259 stay git-side until explicit replace-with-Zentax.

## Out of scope

- RESILIENCE-03 / 280
- Production migrate
- Changing VAT / NI / Reporting Calendar / Accounting Base business SQL
