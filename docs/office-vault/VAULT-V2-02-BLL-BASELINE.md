# VAULT-V2-02 — Business Logic Lock baseline

**Date:** 28.12.2026  
**Worktree:** `C:\Users\hatoo\AppData\Local\Temp\nx-ov-v2-02`  
**Baseline SHA:** `0710ab2c28348c4ac2c916ed56922bf8309fd3ad` (`origin/main`: “Exclude טיפול חיצוני families from previous-period debt via one office-responsibility result.”)  
**KEEP frozen:** `C:\Users\hatoo\AppData\Local\Temp\nx-office-vault-01`  
**V2-01 contracts worktree KEEP:** `C:\Users\hatoo\AppData\Local\Temp\nx-ov-v2-01`

## Migration registry (live re-check at V2-02 start)

| Number | Status |
| --- | --- |
| 304, 305, 306 | Absent. Permanently forbidden. |
| 307 | Taken: `307_client_operations_vat_handling_revisions.sql` |
| 308+ | Free at this baseline. V2 schema may start at 308. |

## Frozen invariants

1. Client Operations writes stay command + atomic RPC; no extra INSERT/trigger on save for Vault.
2. `file_assets` has no SHA-256 / checksum / `updated_at` added for Vault.
3. `assertFileAssetDownloadable(scan_status)` remains fail-closed.
4. Office-wide client access = Owner only (`roleHasOfficeClientAccess`). Admin is grant-based. Platform Owner ≠ office Owner.
5. Module entitlement: `evaluateModuleEntitlement` — `active` / `trialing`; price `0` is not a bypass.
6. Reporting Calendar / period lifecycle stays green; no retroactive month rewrite.
7. Three CO document sources are not all in `client_documents`.

## Baseline tests (expected results frozen; do not rewrite)

Run on this SHA before product edits:

- `apps/api/tests/modules/evaluate-module-entitlement.pure.spec.ts`
- `apps/api/tests/documents/smart-archive-rbac.pure.spec.ts`
- `apps/api/tests/security/stage6-hardening.pure.spec.ts`
- `apps/api/tests/client-operations/client-operations-period-lifecycle.pure.spec.ts`
- `apps/api/tests/client-operations/client-annual-client-document-list.pure.spec.ts`
- `apps/api/tests/client-operations/client-annual-report-tab.pure.spec.ts`
- `apps/api/tests/client-operations/client-operations-annual-capital-operational.pure.spec.ts`

Result on `0710ab2c`: **84 pass, 0 fail, 1 skip** (canonical Zentax folder gate).

## D5

Storage probe remains **BLOCKED / NOT VERIFIED**. Seal reuse is not implemented. Production file-grant activation stays blocked.
