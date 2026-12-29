# VAULT-V2-02B — Performance Isolation (source measurement)

**Live DB query traces: NOT RUN.** Isolated Postgres `127.0.0.1:55434` is not listening. Production load tests are forbidden.

## Client Operations registry

`loadOfficeVaultCoEntry` starts in parallel with chrome/registry RPCs (`officeVaultEntryPromise` next to `chromePromise`). It does not sit on the CO save command path.

Extra reads when migration 308/309 is **not** applied:

| Call | Count | Notes |
| --- | --- | --- |
| `modules` by code `office-vault` | 1 | missing row → locked chrome, no further vault writes |
| entitlement / org_modules | 0 | skipped after missing module |

Extra reads when 308/309 **are** applied (still parallel with registry chrome):

| Call | Count |
| --- | --- |
| `modules` office-vault | 1 |
| `resolveEntitlement` (subscription + optional trial) | 1–2 |
| `organization_modules` | 1 |
| `office_vault_org_state` license purpose (entitlement overlay, table-missing cached) | 0–1 |

No extra INSERT/UPDATE on CO save. `client-operations-commands.service.ts` has no `office_vault` symbol.

## Catalog / digest

- One `office_vault_catalog_page` RPC per page, page_size ≤ 200.
- Identities materialized once into `pg_temp.office_vault_catalog_ids_tmp` (not per-client N+1).
- Digest: one `office_vault_catalog_digest` SQL, SHA-256 fold matching Desktop.

## Quota concurrency

`office_vault_quota_reserve` takes `FOR UPDATE` on the org quota row. Second concurrent grant sees reduced remainder. SQL IT covers this **only** when isolated Postgres exists.

## Standalone overlay

`applyVaultStandaloneAllowlist` is CPU-only. `loadOfficeVaultLicensePurpose` is skipped after a missing-table error for the process lifetime so unapplied migrations do not add a failing round-trip on every subsequent entitlement.
