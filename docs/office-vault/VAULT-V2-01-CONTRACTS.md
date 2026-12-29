# VAULT-V2-01 — Architecture & Contracts

**Date:** 27.12.2026 (final owner approval & pre-implementation verification)  
**Prior contract date:** 26.12.2026  
**V2-01 worktree baseline:** `0ca35267669b07111f0345be713176b07dbb2201` (`origin/main` at V2-01 start: “Fix fees editor layout and backup owner status presentation”)  
**Live `origin/main` at this verification:** `cca3bc884932186a7c7f8fe031d1202f04d21e3a` (“Update localization inventory counts for payroll chart”) — historical V2-01 close SHA, not current baseline.  
**Handover 28.12.2026 live `origin/main`:** `0710ab2c28348c4ac2c916ed56922bf8309fd3ad` (“Exclude טיפול חיצוני families from previous-period debt via one office-responsibility result.”)  
**Worktree:** `C:\Users\hatoo\AppData\Local\Temp\nx-ov-v2-01` (contracts + local NO-GO lock only; detached at V2-01 baseline)  
**KEEP (frozen, never merge, never delete):** `C:\Users\hatoo\AppData\Local\Temp\nx-office-vault-01`  
**Stage:** VAULT-V2-01 only. Do not start VAULT-V2-02.  
**Product code:** none.  
**Owner copies:** personal store `office-vault/VAULT-V2-01-CONTRACTS.md`; canvas `office-vault-v2-01-owner-decisions.canvas.tsx`; this worktree `docs/office-vault/VAULT-V2-01-CONTRACTS.md`.

VAULT-V2-01 is closed at the architectural-contract level. There is no product implementation. VAULT-V2-02 has **not started**. D5 Storage probe is **BLOCKED** (no authorized isolated environment).

This document **preserves every previously approved product requirement** and adds the final security and consistency corrections. It does not reopen the approved Office Vault concept.

---

## 0. Permanent NO-GO — VAULT-01

VAULT-01 is a **permanent release NO-GO**. It must not appear in any subsequent NodexPro release, including accidental inclusion of files or migrations while shipping unrelated modules.

| Artifact | Status |
| --- | --- |
| `304_office_vault_module_rbac.sql` | Forbidden filename and number |
| `305_office_vault_schema.sql` | Forbidden filename and number |
| `306_office_vault_cdc_and_claim.sql` | Forbidden filename and number |
| `office_vault_record_source_change` | Forbidden CDC |
| `office_vault_claim_archive_item` / SKIP LOCKED claim | Forbidden |
| `confirmed_xmin` write cursor | Forbidden |
| `office-vault-worker.service.ts` `setInterval` | Forbidden |
| `runOfficeVaultMonthlyArchiveScheduler` | Forbidden on Work Engine |

Equivalent mechanisms under other names are also forbidden: PostgreSQL logical replication / `pg_notify` / LISTEN for vault catch-up; `xmin` / `ctid` / `pg_snapshot_xmin` write watermarks; SKIP LOCKED archive queues; permanent in-process `setInterval` archive workers; Work Engine jobs whose type/name is vault archive orchestration.

KEEP tree `nx-office-vault-01` stays frozen. Do not delete it. Do not merge it. Do not cherry-pick it. Do not apply migrations **304–306**. Do not reuse numbers **304–306**.

Local lock (this worktree only, **not** on `origin/main` yet):

- `apps/api/tests/office-vault-v2/vault-01-release-nogo.spec.ts`
- `.cursor/rules/office-vault-v2-nogo.mdc`

A Cursor rule is **not** sufficient. V2-02 must wire the same lock into Architecture Enforcer and GitHub CI so **every** NodexPro release on `main` fails closed if VAULT-01 artifacts reappear. See §18.

### 0.1 Migration registry (re-checked 27.12.2026 against live `origin/main` SHA `cca3bc88`)

| Number | Status |
| --- | --- |
| 304, 305, 306 | Permanently reserved / forbidden (VAULT-01). **Absent** on live `origin/main`. |
| **307** | **Taken.** `307_client_operations_vat_handling_revisions.sql` (BUG-022). Not a vault migration. **Do not reuse 307.** |
| 308, 309, 310+ | **Absent** on live `origin/main` as of `cca3bc88`. First free numbers for future V2 schema **only after** a live re-check at the start of V2-02. |

Canonical migrations remain in the approved OneDrive Zentax folder. This worktree does not apply migrations. **Migrations 304–306 remain permanently forbidden.** No migration is applied in this stage.

---

## 1. Product boundary

Office Vault is a **commercial Windows desktop library**, not Dropbox, not cloud sync, not Backup Engine.

- NodexPro supplies **copies** through a dedicated Export API.
- Desktop owns local storage, binders, SQLite catalog, local schedule, OCR/index, local delete.
- **No** reverse upload of local files into NodexPro.
- **No** mutate/delete of cloud documents from Vault.
- **No** direct DB, service_role, admin Storage, or Client Operations business commands from Desktop.
- Accountant continues in NodexPro if Vault is off, uninstalled, or failing (**Business Logic Lock**).

Work Engine remains the only platform orchestrator. Local Vault schedule is **not** a platform workflow.

Accounting Base, Country Pack, DocFlow, Work Engine, Backup Engine: **do not change** for the archive.

Office Vault is a **one-way** copy channel. Reverse traffic is limited to authentication, licensing, grant commands, and technical run statistics. No document bytes travel back to NodexPro.

---

## 2. Business Logic Lock

### 2.1 Invariants frozen from V2-01 baseline `0ca35267`

1. Client Operations writes stay command + atomic RPC; no extra INSERT/trigger on save for Vault.
2. `file_assets` has no SHA-256 / checksum / `updated_at` in `001_core_schema.sql` (columns: `id, organization_id, storage_provider, storage_key, file_name, mime_type, file_size, uploaded_by, access_level, created_at`, unique `(organization_id, storage_key)`). Do not add checksum columns for Vault.
3. `assertFileAssetDownloadable(scan_status)` remains fail-closed (`document-download-guard.ts`).
4. Office-wide client access = Owner only (`roleHasOfficeClientAccess`). Admin is grant-based. Platform Owner ≠ office Owner.
5. Module entitlement: `evaluateModuleEntitlement` — `active` / `trialing`; price `0` is **not** a bypass.
6. Reporting Calendar / period lifecycle: `client-operations-period-lifecycle.pure.spec.ts` stays green; no retroactive month rewrite.
7. Three CO document sources are **not** all in `client_documents`.

Live `origin/main` has moved to `cca3bc88` (localization inventory after payroll chart; includes BUG-022 VAT handling `75bc83d2`). Those changes are **out of Office Vault scope**. V2-02 must re-baseline from then-current `origin/main`, re-run the lock tests, and **not** modify expected results.

### 2.2 Files V2 must not modify for the archive

Client Operations save / read of workspace, annual, capital; `file_assets` schema; Accounting Base; Country Pack; DocFlow; Work Engine schedulers; Backup Engine (`BACKUP_CONTRACT_VERSION`, heartbeat, COMPLETE meaning).

### 2.3 Baseline tests (run before any V2-02 product merge; not weakened)

- `apps/api/tests/office-vault-v2/vault-01-release-nogo.spec.ts` (local lock; must be on `main` before V2-02 product merge)
- `apps/api/tests/modules/evaluate-module-entitlement.pure.spec.ts`
- `apps/api/tests/documents/smart-archive-rbac.pure.spec.ts`
- `apps/api/tests/security/stage6-hardening.pure.spec.ts` (download guard)
- `apps/api/tests/client-operations/client-operations-period-lifecycle.pure.spec.ts`
- Existing CO documents / annual / capital command specs (unchanged expected results)

Do not disable tests to pass CI. If a Business Logic Lock test turns red because of Vault work — **STOP**.

### 2.4 After implementation

Compare behavior to the V2-02 start baseline (then-current `origin/main`). Independent regression. Do not change expected results to pass Vault tests.

---

## 3. Source Adapter contract

Desktop never classifies periods, permanence, or export eligibility.

```
SourceAdapter
  source_key: stable string
  listCatalogPage(org_id, acl, history_window, keyset) -> CatalogFragment
  classifyPermanent(row) -> boolean          # source truth, not Desktop
  reportingPeriod(row) -> { year, month? } | tax_year | declaration_id | null
  fileIdentity(row) -> { document_id, file_asset_id, storage_key, file_size }
```

Upload date is **not** the reporting period.

### 3.1 First module: Client Operations (only adapter enabled initially)

| `source_key` | Tab | Tables (actual) | Period | File identity |
| --- | --- | --- | --- | --- |
| `client_operations.documents` | מסמכים | `client_document_folders`, `client_documents`, `client_document_profiles` | Do not invent. Folder/`system_key` only if source already encodes it; else period null | `client_documents.id` + `file_asset_id` |
| `client_operations.annual_report` | דוח שנתי | `client_annual_*` with `tab_scope = 'annual_report'`; `client_annual_report_year_instances`; `client_annual_submission_rows`; `client_annual_submission_files` | `tax_year`; filed year folders | row/submission/file ids + `file_asset_id` |
| `client_operations.capital_declaration` | הצהרת הון | same `client_annual_*` with `tab_scope = 'capital_declaration'` + `client_capital_declaration_instances` | instance `id` / `sequence_no`; live checklist is **shared**, not per-instance | instance + row/submission file + `file_asset_id` |

**Out of first adapters (not in spec §5.1):** Document Hub `documents` / `document_versions`; client-card `entity_file_links`; unassigned secure-intake received files.

Permanent vs period-bound: each adapter marks rows. Desktop always archives permanent client documents **independent of the install history window**.

### 3.2 Clients

Core fields (013): `status ∈ {active, inactive, pending}`; `lifecycle_state` includes `archived`; `is_archived`. There is **no** status `closed`.

Catalog lists every client in the caller’s **existing** Core ACL, including inactive, archived (Owner OFFICE), pending, and clients with zero documents (empty binders). Do not add client statuses.

Office-wide archive = Owner only. Staff/Admin keep grant/assigned scope. Do not auto-expand.

### 3.3 Future adapters

Invoices, DocFlow, Payroll, Accounting Base — disabled until Platform Owner enables `source_key`. Adding a source must not require a Desktop rewrite: unknown sources render as generic binders from catalog fields.

---

## 4. Export catalog aggregate

**Name:** `office_vault_catalog_aggregate`  
**Read:** one tenant-scoped RPC / GET page. **Forbidden:** loop of per-client CO aggregates.

### 4.1 Page payload (ready to render / ready to store locally)

- `snapshot_id`, `consistency_mode`, `issued_at`, `timezone`
- `history_window` echoed (`all` \| `calendar_year` \| `{ year, month }`)
- `clients[]` (id, display_name, status, is_archived, empty binder flag)
- `folders[]` / `parents[]` (source_key, parent identity, original names)
- `documents[]`: source_key, client_id, parent ids, original name, document_id, file_asset_id, version identity, file_size, mime, scan_status, period fields from adapter, `is_permanent`, `cloud_present`
- `pagination`: keyset `{ after_client_id, after_source_key, after_record_id }`, `has_more`, `page_size` (bounded, default 200, max 200)
- `enabled_sources[]` from Owner config
- `entitlement_summary` (plan/features **labels** from backend, not Desktop rules)
- `storage_download_hosts[]` — HTTPS host allowlist for this environment (see §16). Not a cloud-vendor SDK contract.

No file bytes. No Storage admin credentials. No `service_role` to Desktop.

### 4.2 Snapshot consistency — bounded live reconcile (replaces silent skip)

Timestamp alone is **not** a snapshot. xmin / CDC / write cursor / permanent worker / long held transactions are **forbidden**.

**Closed:** live reconciled catalog. PostgREST/RPC cannot hold an MVCC snapshot across pages.

**Completeness horizon** for a run is **not** “whatever the keyset happened to return.” It is:

> The exportable identity set of `(source_key, document_id, file_asset_id, version_identity)` that the backend hashes at run start and again at run end, using one tenant-scoped aggregate SQL per enabled source (COUNT + 64-bit `hashtextextended` fold, or equivalent). Desktop independently folds the same identities it actually received.

Procedure:

1. `consistency_mode = live_reconcile`.
2. `office_vault.begin_run` (or first catalog page) records `run_id`, `bound_issued_at`, `catalog_digest_start` (count + hash per source). This is the **bound**.
3. Desktop performs a **full keyset scan** (page size ≤ 200). Server does not keep a write watermark.
4. Desktop folds `catalog_digest_received` from identities on the pages.
5. After `has_more = false`, Desktop calls `office_vault.finalize_run`. Backend recomputes `catalog_digest_end` with the same aggregate SQL.
6. **Success** only if all of:
   - `catalog_digest_received == catalog_digest_end`
   - every required item for that digest either downloaded with a verified seal or was already present locally at that identity
   - no unsafe filesystem skip occurred (§17)
7. If `catalog_digest_start != catalog_digest_end`, the exportable set moved during the run (concurrent insert / update / delete / ACL / version change / page membership change). Desktop may perform **at most two additional full scans**. After that, if the received digest still does not equal the latest end digest → run status **`incomplete`**, not `successful`. No infinite loop.
8. Two identical scans **without** matching the server identity digest are **not** proof of completeness.
9. A document that appeared and disappeared between checks and is no longer available to the source is **not promised**.
10. “Last successful update” is written only for a `successful` run. `incomplete` / `error` must not advance it.
11. Partial page sets must **not** flip “last successful archive”.
12. If Owner disables a source or ACL shrinks mid-run, later pages reflect live truth; completeness is versus `catalog_digest_end`, not versus the start digest.

This protocol does **not** freeze a serializable snapshot. It proves Desktop’s received identity set equals the live exportable set at finalize time, with a bounded retry. Residual: a row inserted and deleted entirely between start digest and end digest is intentionally not promised (rule 9).

---

## 5. Content integrity — closed model

**Fact:** CO `file_assets` has no SHA-256. Hub `document_versions.checksum` is out of CO adapters. Do **not** add CDC or checksum columns to the CO save path. Do **not** hash inside existing CO save commands.

**Closed seal:** hash **at grant**, vault-owned table only.

| Check | Rule |
| --- | --- |
| Stable file identity | `file_asset_id` + `storage_key` + `file_size` |
| App-path immutability | CO uploads `upsert: false`, unique `(org, storage_key)`. Display rename does not change bytes → **no re-download** |
| Storage generation | If Storage returns generation/ETag, bind the seal to it. **NOT VERIFIED on production.** Fallback: identity triple |
| Download matches grant | Command returns `expected_size` + `sha256_hex` of bytes the server bound for this grant |
| Size | Desktop rejects if downloaded length ≠ `expected_size` |
| Digest | Desktop SHA-256 of temp file must equal grant `sha256_hex` before atomic commit into the library |
| Corrupt / mismatch | Temp deleted; previous good local version kept; item error; run not successful |
| Object replaced during download | Generation/ETag mismatch or digest fail → error, retry grant (bounded); do not mark complete; do not replace good local copy |
| Catalog hashing | **Forbidden.** Never hash the archive at list time |
| Local SHA-256 alone | **Not** proof of cloud origin; proof is match to **grant seal** |
| ETag | **Not** automatically equivalent to SHA-256 (MD5 / multipart composite possible) |

Table (V2-02, not now): `office_vault_file_seals` keyed by `(organization_id, file_asset_id, storage_key, file_size, generation?)`. Compute once per identity; reuse only if immutability of that object is confirmed. FORCE RLS; service_role RPC only.

### 5.1 How SHA-256 is produced at `office_vault.issue_file_grant`

**Chosen mechanism on current infrastructure (no purchase):**

1. Backend authorizes the grant (auth, device, membership, ACL, source, entitlement, ownership, scan, rate limit).
2. If a seal row exists for the identity **and** the live Storage generation/ETag (when available) still matches the sealed generation → **reuse**. Do not re-read bytes. Do not re-hash.
3. Else the API streams the Storage object **once** through the backend (`storage.download` / equivalent GET as service_role). Hash with **streaming SHA-256** (`crypto.createHash('sha256')` over chunks). **Forbidden:** `arrayBuffer()` / loading the whole object into API RAM. Chunk size bounded (implementation target 64–256 KiB).
4. Seal row is inserted **only after** the stream completes and the digest is final. Interrupted / aborted hash → **no seal row**, no grant URL, retry later. No half-written digest.
5. **Single-flight:** unique constraint on the seal identity; concurrent grants wait or receive `409` and retry. No parallel re-hash of the same object.
6. First mass import therefore incurs **two Storage transfers per new identity**: (a) API hash stream, (b) Desktop signed download. Subsequent grants for an unchanged identity reuse the seal (one Desktop download only if the file is not local). **Do not re-hash a confirmed unchanged version.**
7. Catalog listing never reads object bytes.
8. Rate limits: per-office grant/hash concurrency default **4**; platform-wide hash concurrency cap (Owner-configurable, below interactive NodexPro). Existing `rateLimit` middleware on vault routes. Adaptive backoff. Night window.

**Honest costs / limits:**

| Topic | Fact |
| --- | --- |
| Double byte transfer | **Yes**, on first seal of an identity. API is not a permanent byte proxy after the seal exists. |
| Extra Storage egress | **Yes**, first seal. Owner-configurable grant concurrency (default 4) bounds it. Night window + adaptive throttle. |
| CPU | SHA-256 on Render during first seal. Must not starve interactive NodexPro (lower priority / bounded concurrency). |
| Race hash vs Desktop GET | Residual if Storage overwrites the same key without generation. Fail closed on digest/size. Do not replace a verified local copy. |
| Out-of-band overwrite | **NOT VERIFIED** that production Storage objects are immutable. Residual risk remains. |
| Reuse without immutability proof | **Forbidden.** If generation/ETag is missing, reuse only the identity triple **and** still fail closed on Desktop digest mismatch. |

**Owner options (do not buy, do not change production in V2-01):**

| Option | Effect | Requires owner approval later |
| --- | --- | --- |
| **A (default)** | Hash-at-grant + reuse table. Accept 2× egress on first seal. No CO save-path change. | No extra infra |
| B | Add SHA-256 at original CO upload | **Reopens Business Logic Lock.** Forbidden unless owner explicitly reopens CO save path. |
| C | Native Storage SHA-256 metadata | **NOT VERIFIED** that Supabase Storage exposes a trusted SHA-256 today. Do not pretend ETag is SHA-256. |

---

## 6. Named commands

Align with existing registry style (`backup.create`, module commands). Each command returns the **full refreshed aggregate of its context**. No generic PATCH. No hidden GET writes.

| Command | Context aggregate returned | Notes |
| --- | --- | --- |
| `office_vault.enroll_device` | `office_vault_device_aggregate` | Org-scoped; device attestation; hashed credentials; max devices from Owner |
| `office_vault.refresh_device_session` | `office_vault_device_aggregate` | Rotate access token; refresh reuse detection |
| `office_vault.revoke_device` | `office_vault_device_aggregate` | Stops catalog + **new** grants; **does not** delete local files; **does not** instantly invalidate already issued signed URLs |
| `office_vault.issue_file_grant` | `office_vault_grant_aggregate` | Short-lived signed URL + seal; full checks below |
| `office_vault.begin_run` | `office_vault_run_aggregate` | Records digest bound |
| `office_vault.finalize_run` | `office_vault_run_aggregate` | Completeness vs digest; stats |
| `office_vault.record_run_stats` | `office_vault_run_aggregate` | Confirmed technical metrics only; no filenames, no OCR text |
| `office_vault.activate_free` | `office_vault_entitlement_aggregate` | Uses `evaluateModuleEntitlement` + Owner plans |
| `office_vault.upgrade_pro` | `office_vault_entitlement_aggregate` | Price/trial/features from aggregate, never hardcoded |
| `office_vault.issue_installer` | `office_vault_installer_aggregate` | Idempotent intent; does **not** increment download count |
| `office_vault.confirm_installer_download` | `office_vault_installer_aggregate` | Counted event; idempotent; not auto-update |
| `office_vault.issue_library_transfer_grant` | `office_vault_device_aggregate` | Wraps library key for destination device |
| `office_vault.set_owner_config` | `owner_office_vault_module_aggregate` | Platform Owner only |

Exact string registration is V2-02 against the live command registry. Do not invent parallel `office_vault.view` permissions unless product reopens RBAC; reuse Core ACL + module entitlement + device session.

Audit all of the above (critical writes). Tenant isolation on every query.

`office_vault.issue_file_grant` **must** re-check, in this order, fail-closed:

1. Authentication (short-lived access token).
2. Device authorization (not revoked, bound to this user+org, credential not cloned — see §7).
3. Organization membership (`status = active`).
4. Core ACL (`roleHasOfficeClientAccess` / grants — office-wide = Owner only).
5. Client access for the file’s client (backend-resolved, not Desktop-supplied as authority).
6. Source permissions (enabled `source_key` from Owner config).
7. Module entitlement (`evaluateModuleEntitlement`).
8. File asset ownership (`file_assets.organization_id` = session org).
9. Document identity (adapter row exists and points to this `file_asset_id`).
10. File version identity.
11. Storage object identity (`storage_key` loaded from DB, never from Desktop as authority).
12. `assertFileAssetDownloadable(scan_status)`.
13. Rate limits (existing `rateLimit` middleware; vault limits **below** interactive NodexPro).

Desktop may send `document_id` / `file_asset_id` / `source_key` as **hints**. Backend **ignores** Desktop `organization_id`, `storage_key`, and foreign `client_id` as authorization. Backend loads the join itself.

---

## 7. Device authentication protocol

**Do not** use a shared static office API key.  
**Do not** treat `device_id` as proof of authorization.  
**Do not** create a parallel user identity store. Reuse Core Authentication users, memberships, and sessions for **human** identity. Vault adds a **device** binding on top.

Do **not** reuse `mfa_trusted_devices` rows as Vault devices. MFA trust is a different product surface.

### 7.1 Steps

1. **Primary user auth.** Existing Core login (GoTrue / NodexPro session). Human user is a member of the office.
2. **Authorization to connect a device.** Existing membership + `evaluateModuleEntitlement(office-vault)` + Owner device cap. Office Owner may connect office-wide; staff only within existing ACL. Platform Owner ≠ office Owner.
3. **Register device.** `office_vault.enroll_device` inserts `office_vault_devices` (`organization_id`, `user_id`, `device_id`, attestation hash, status `active`, `created_at`). Attestation is a machine-bound public key or DPAPI-sealed device secret **hash**. Attestation is **not** sufficient without the issued credential.
4. **Issue device-bound credentials.** One-time refresh secret (cryptographic random). Store **only a hash** (Argon2/bcrypt, same class as other secrets). Return the secret **once** over TLS. Desktop seals it with Windows DPAPI (`CryptProtectData` / Credential Manager, user scope) in the native process. Never SQLite plaintext, never JSON config, never logs, never renderer unless a future UI must display a non-secret device name.
5. **Short-lived access token.** Opaque or JWT issued by NodexPro API, bound to `user_id + organization_id + device_id + session_id`. TTL minutes-class (proposal **15 minutes**, Owner-editable). Catalog and grants require this token, not the refresh secret.
6. **Refresh.** `office_vault.refresh_device_session` over HTTPS with the refresh secret. Issues a new access token. TLS certificate verification **must not** be disabled.
7. **Rotate refresh credentials.** Each successful refresh issues a new refresh secret and invalidates the previous hash (rotation).
8. **Reuse detection.** Presenting a previously rotated refresh secret → treat as theft → **revoke that device immediately**, fail closed, audit. Do not issue a new token.
9. **Revoke.** `office_vault.revoke_device` sets status `revoked`. Further catalog pages and **new** grants fail. Local library is **not** deleted.
10. **Re-authorize.** After revoke, a new enroll is required (step 1–4). Old refresh secrets never work.

Clone protection: access and refresh tokens are bound to the enrolled attestation. A copied DPAPI blob on another Windows user/machine fails unprotect or fails attestation check at refresh. This is **not** a claim against a local administrator or malware on the same Windows profile.

### 7.2 Signed URL TTL (D2 — owner accepted 60s / max 120s)

Existing platform pattern: `SIGNED_URL_EXPIRES_SEC = 60` in `file-access.service.ts`. Vault default **60 seconds**. Owner may raise per office up to **120 seconds**. **No automatic TTL increase** beyond 120s.

Supabase `createSignedUrl` tokens **cannot be revoked before expiry** with current APIs (**limitation, not a promise of instant revoke**). Residual window = grant TTL.

| Situation | Behavior |
| --- | --- |
| Large file (`expected_size` / bandwidth > TTL) | One URL is not required to cover the whole transfer. Desktop downloads in **bounded chunks**. If the URL expires, request a **new grant** (full auth). Resume with HTTP Range **only if** Storage honors Range on that signed URL (**NOT VERIFIED**). If Range is unsupported: restart into the same temp file without committing; do not replace a good local version. |
| Slow internet | Same as large file. Do not silently bump TTL. |
| URL expires during an active GET | Abort that HTTP request. New grant. Resume as above. |
| Interrupted download | Temp stays inside archive root; not “saved”. Next run/new grant resumes. |
| HTTP Range | Optional optimization. Must not skip digest of the **complete** object before commit. |
| Device revoked | New grants and catalog fail immediately. In-flight signed URL works until TTL. Local library untouched. |
| User ACL / membership change | New grant re-checks Core ACL. In-flight URL until TTL. |
| Entitlement expired | New grants fail. Previously downloaded files remain locally. In-flight URL until TTL. |

Every re-issue of `office_vault.issue_file_grant` runs the full §6 check list against **current** auth, device, ACL, source, entitlement, ownership, and scan status.

---

## 8. Free / Pro and installer accounting

### 8.1 Entitlement

- Module code: `office-vault` (sellable, not `is_system`).
- Plans and **feature flags** live in Platform Owner module config / `module_plan_limits`. **Do not** hardcode Free vs Pro in Desktop or API if-else on price.
- Reuse `organization_module_subscriptions` + `evaluateModuleEntitlement`.
- Suggested initial mapping (Owner-editable, not code):

**Free:** auto archive from NodexPro, manual refresh, local library, preview, name search, save, print, offline.

**Pro:** Free + full-text, OCR, manual add, drag-drop, custom folders, import existing archive, standalone subscription.

Expiry: previously stored files stay viewable/exportable. Paid **operations** follow entitlement. New **cloud** copies need a live source entitlement.

### 8.2 Standalone Pro

See **§25 (D3 approved)**. Existing accounting office licenses `office-vault` on the **same** Core org. Standalone Pro uses an isolated standalone Core tenant with a **module allowlist**, not a dummy accounting office. Current `organizations` has **no** `kind` column — standalone checkout schema is **NOT VERIFIED** until V2-02. Do not implement it now.

Do not create a parallel billing engine. Do not fake CO clients.

### 8.3 Installer downloads

See **§26 (D4 approved)**. Private Storage + authorized signed installer grants. Server counter per office / standalone license. Commercial accounting **must not** rely on untrusted browser or Desktop confirmation.

| Event | Counts as paid installer download? |
| --- | --- |
| Button click / `issue_installer` intent | No |
| Failed payment | No |
| Interrupted download / retry of same `issue_id` | No |
| Auto-update (`issue_update`) | No |
| Desktop “I downloaded it” | **No** (untrusted) |
| `confirm_installer_download` first success per `issue_id` | Yes |

Defaults (Owner-editable): 2 free downloads; subsequent price **0** until Owner sets otherwise. Download, install, and activation remain **separate** metrics.

**Honest limit:** browser received-all-bytes is **not promised** on Storage signed GET. Authenticode certificate is **not purchased** in this stage.

**NOT VERIFIED:** installer binary / signed MSI hosting does not exist on `origin/main`.

---

## 9. Local security and key transfer

| Asset | Protection |
| --- | --- |
| Library files | Encrypted at rest; per-office library isolation |
| SQLite catalog | Encrypted; same office key |
| Full-text index | Encrypted; same office key |
| Device refresh token | Windows DPAPI (or OS keystore); never plaintext on disk |
| App lock | PIN/password + idle auto-lock (period from local settings, not a server business rule) |
| Temp downloads | Write to temp **inside archive root**, verify, atomic replace, wipe temp |
| Path / names | §17; original Unicode names in catalog metadata; sanitized Windows path only for FS ops |
| Preview | Treat PDF/Office/images as untrusted; no macros/scripts; no Office Vault as SYSTEM |
| Signed URLs | Memory only; never SQLite; never logs; never telemetry; never crash dumps |

**Key transfer:** library master key is **not** bound only to TPM/machine with no export path. `office_vault.issue_library_transfer_grant` (office Owner / entitled actor) wraps the key to the **destination device public key** after that device enrolls. Old device can be revoked separately.

Do not claim protection against a Windows administrator or malware.

---

## 10. Performance budgets (Isolation)

Budgets are **gates**, not claims. Production load tests are forbidden. Measure on fixtures in V2-05.

### Server

- 1 catalog RPC per page; no N+1; keyset only.
- Digest bound = one aggregate SQL per enabled source, not a per-row loop.
- No hashing at catalog; seal only on grant / first identity.
- Default grant concurrency per org: **4** (Owner-configurable).
- Rate limit archive endpoints below interactive NodexPro (`apps/api/src/middleware/rate-limit.ts`).
- Bytes travel Storage signed URL → Desktop, not through API, except the **first-seal** stream in §5.1.
- Night windows (office TZ; IL = `Asia/Jerusalem`): groups **02:00, 03:00, 04:00, 05:00**. `hash(org_id) % 4` plus jitter weighted by **expected document volume**, not office count alone. Owner-configurable.
- If the PC is off at night: run the missed job in the background on next Windows logon, Below Normal, after interactive session is usable. Never two archive runs on one library at once.

### Desktop

- Background Below Normal; cap CPU / RAM / disk / net; default **2** parallel downloads; adaptive backoff; OCR concurrency capped and idle-only.
- OCR failure does not fail archive.
- No interrupting toasts for background work.

### Measurable acceptance criteria (V2-05 fixtures, not production)

| Criterion | Gate |
| --- | --- |
| Catalog page | ≤ 1 RPC; page_size ≤ 200; no N+1 queries in traces |
| Digest bound | ≤ 1 aggregate SQL per enabled source per begin/finalize |
| Interactive CO | Vault night/background run must not add CO save-path queries (compare query counts on fixture) |
| First import 10k docs | Completes or reports `incomplete`; does not deadlock API; grant concurrency ≤ 4 |
| Morning wake | Missed run starts in background; UI remains usable; one run mutex per library |
| Sizes | 100 / 500 / 1 000 / 3 000 clients; 10k–300k documents; overlapping offices |

Record before/after API→DB query counts. Do not assert “no impact” without numbers. Do not load-test production.

---

## 11. Desktop library (contract only; implementation V2-03)

SQLite catalog: source identity, document identity, file asset identity, version identity, local path, content digest, download state, index state, version history, **intentional local delete marker**.

Cloud unlink → keep local. Local delete → confirm + marker so monthly update does not restore without consent; explicit restore from cloud if still available.

Resume: temp files + atomic complete; interrupted run is not success.

First install: user picks disk; show client count, document count, estimated bytes, free space; refuse if insufficient. History window: all / current year / selected period; permanent docs always. Later deepening must not re-download unchanged identities.

UI: Deep Ocean; RTL Hebrew / Russian / English; compact NodexPro buttons if any web Owner UI. Statuses: archive current / updating / incomplete / error / waiting / disk / offline / indexing — **server** states from entitlement/run aggregate; **local** states from SQLite only. “Last successful update” only after a complete reconciled catalog download of all required items.

Email: OS mail client with attachment; no Vault SMTP; no delivery tracking; no mailto-universal promise.

Excluded: Backup Engine for Vault, cloud backup of local files, sharing, invites, remote library access, NAS, reverse sync.

---

## 12. Platform Owner surface (V2-02 — contract only)

Register `office-vault` in the **existing** Platform Owner → Modules catalog (`modules` + `owner_modules_list_aggregate`). **Do not** create a separate sidebar section.

| Field | Initial contract |
| --- | --- |
| `modules.code` | `office-vault` |
| `is_system` | `false` |
| `is_sellable` | `true` |
| Global status `modules.is_active` | **OFF** (`false`) |
| Initial catalog price | **0 ILS** (zero-price supported) |
| Open button | Existing Open → `/platform-owner/modules/office-vault` (same `open_detail` action) |

Do **not** change other module configurations. Extra detail tabs only when `module_code === 'office-vault'`. CO / payroll / other module tab arrays stay unchanged except that extra-tab branch.

Owner management contracts for this module (all backend aggregates; UI render-only): Free/Pro plans, feature entitlements, source configuration, connected organizations, devices, installer downloads, installations, activations, archive usage, revenue, infrastructure costs, profitability.

Revenue and profitability are **Accounting Base** + existing subscription/pricing reads. Usage Ledger is technical consumption only. See §31–§33.

---

## 13. Implementation plan (do not auto-start)

| Stage | Content | Start |
| --- | --- | --- |
| **VAULT-V2-01** | This document + local NO-GO lock | This delivery |
| VAULT-V2-02 | Server + Owner UI + tests + Enforcer/CI lock on `main` | Owner permission only |
| VAULT-V2-03 | Windows app + installer | After 02 |
| VAULT-V2-04 | Pro / OCR / standalone | After 03 |
| VAULT-V2-05 | Independent acceptance | After 04 |

Release gates: Architecture, Business Logic Lock, Security, Tenant Isolation, Data Integrity, Performance Isolation, Desktop Reliability, Commercial Entitlement, Installer & Update, Independent Acceptance. Green CI is not product-ready.

---

## 14. Mandatory cloud connection architecture

Desktop is **not** architecturally bound to Supabase as a product. It is bound to the **NodexPro Export API contract**. If NodexPro later moves Storage, Desktop keeps the same commands; only `storage_download_hosts[]` and signed URL format on the grant aggregate change.

```mermaid
sequenceDiagram
  autonumber
  participant D as Windows Office Vault
  participant API as NodexPro API (Render HTTPS)
  participant Core as Auth / Device / ACL / Entitlement
  participant Cat as Catalog aggregate
  participant G as issue_file_grant
  participant S as Object storage HTTPS
  participant L as Local Windows library

  D->>API: TLS user login (Core)
  API->>Core: membership + entitlement
  D->>API: office_vault.enroll_device
  API-->>D: device refresh secret (once)
  D->>API: office_vault.refresh_device_session
  API-->>D: short-lived access token
  D->>API: catalog page (token)
  API->>Cat: tenant RPC keyset ≤ 200
  Cat-->>D: metadata only
  D->>API: office_vault.issue_file_grant (token, document_id)
  API->>Core: auth, device, ACL, source, scan
  API->>G: seal reuse or stream-hash
  G-->>D: signed GET URL + sha256 + size + expiry
  D->>S: HTTPS GET (no NodexPro Authorization)
  S-->>D: object bytes
  D->>L: sanitize + contain + digest + atomic commit
```

### 14.1 Allowed

Windows Desktop → HTTPS → NodexPro API on Render → Authentication / Device Authorization → Tenant Isolation / Core ACL → Entitlement / Source Permissions → Catalog Aggregate → Authorized Download Grant → Temporary Signed Storage URL → Direct file GET from object storage → Local Windows Library.

The only direct cloud-storage contact is **GET of one object** via a URL the API just issued.

### 14.2 Forbidden on Desktop

Must not obtain or store: Supabase `service_role`, Supabase `anon` for database REST, PostgreSQL URLs, Storage admin keys, a shared office API key, backend signing keys, NodexPro admin tokens.

Must not: connect to PostgreSQL; run Supabase REST queries; call Supabase RPC; use Storage listing; mint signed URLs; decide document ACL locally; download another office’s files; upload local files to NodexPro; mutate or delete cloud documents.

---

## 15. Secure signed download grants

Existing platform pattern to reuse: `file-access.service.ts` / CO document open — `createSignedUrl(storage_key, 60)`. Vault uses the **same class** of object GET URL, not a new Storage admin path.

| Signed URL property | Contract |
| --- | --- |
| TTL | 60s default, 120s hard max |
| Scope | Single `storage_key` in the office bucket |
| Listing | Not granted |
| Upload / update / delete | Not granted (`createSignedUploadUrl` must not be used here) |
| Other objects | Not granted |
| Persistence | Memory only |
| Logging | Forbidden (URL, token, query string) |
| Re-issue | Always re-runs the full check list in §6 |
| Desktop accept | HTTPS only; host ∈ `storage_download_hosts[]` from aggregate; no NodexPro `Authorization` header to Storage |
| Redirects | Follow only while next hop stays on the allowlist; otherwise abort |
| IDOR | Backend join org→client→document→asset→key; Desktop IDs are hints |

Unsafe substitution: if Desktop is given a URL whose host is not allowlisted, **do not download**.

---

## 16. Trusted download origin

`storage_download_hosts[]` is part of the catalog/grant aggregate (server-owned).

Today’s expected values are Supabase HTTPS storage hosts. They are **configuration**, not a Desktop vendor SDK. A future Storage provider changes the allowlist on the API, not Desktop business logic.

Desktop TLS: system trust store; **no** `rejectUnauthorized = false`.

---

## 17. Windows filesystem security (Desktop Security Gate)

All names from the cloud (file, client, folder, category) are **untrusted input**, even when they arrived through the authorized API.

Original display names are stored as catalog **metadata**. Filesystem operations use only a sanitized relative name.

### 17.1 Filename sanitization

Reject or replace:

`../` `..\` `/` `\` `:` `*` `?` `<` `>` `|` `"` NUL and other control characters; absolute paths; drive-letter paths (`C:\`); UNC (`\\`); `\\?\` / `\\.\` device paths; Alternate Data Streams (`file.pdf:secret`); encoded traversal (`%2e%2e`, overlong UTF-8); dangerous Unicode controls / bidi overrides used to spoof; trailing spaces and trailing dots; empty names; `.` and `..`.

Reserved device names (any case, with or without extension): `CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`, and other Windows reserved device names.

Preserve Hebrew, Russian, and English letters after sanitization. Do not flatten unique documents to `file.dat` when a safe Unicode name exists.

### 17.2 Archive root containment

Sanitizing the name is **not** enough.

Before every create/write:

1. User-chosen archive root is opened once with a directory handle (`CreateFileW` + `FILE_FLAG_BACKUP_SEMANTICS`).
2. Child opens use that handle as `RootDirectory` (`NtCreateFile` / equivalent). Do not re-parse a concatenated string as a new absolute path.
3. After open, `GetFinalPathNameByHandleW` (or NT path) + volume serial + file-id (`FILE_ID_INFO`) must prove the object is **inside** the root’s volume+id tree.
4. **Forbidden:** `startsWith` on strings as the only check.
5. Open reparse points / junctions / symlinks **without** following them into a target outside the root (`FILE_FLAG_OPEN_REPARSE_POINT`). If the final file-id is outside the root → abort that item.
6. Hard links: refuse to replace a destination whose file-id is already linked outside the root, when detectable.
7. TOCTOU: do not validate a path string, then later `CreateFile` on the same string after a race. Keep the handle.

Unsafe path → do not write; do not overwrite; record a safe diagnostic (no raw path injection into logs beyond a bounded error code); that item fails; **the run cannot be `successful`**; continue other items.

Never use a cloud `storage_key` as a local filesystem path.

### 17.3 Collisions

Same display name, case-only difference, Unicode normalization, post-sanitization clash, long paths (`MAX_PATH` / `\\?\` policy), re-download, clash with a user-created local file.

Resolution key = **stable document identity + version identity**, not the display name. Do not overwrite a different document because names match. Previous versions remain according to the approved version contract.

### 17.4 Safe write

- Temp file created **inside** the archive root via the root handle.
- Max bytes from grant `expected_size` (+ small header slack = 0; cap at expected_size).
- Hash while writing; compare to grant `sha256_hex`.
- Atomic replace (`ReplaceFileW` / `MoveFileEx` with `MOVEFILE_REPLACE_FILE` only when identity matches the same document version).
- Crash: leftover `*.vault-tmp` cleaned; destination previous version intact.
- Incomplete temp is never “saved.”
- Do not auto-execute downloads.
- Do not trust extension as type. Preview uses a sandboxed viewer; **no macros, no scripts, no active content** during auto preview/index.
- Archives (zip) are **not** extracted without a separate Zip Slip + bomb gate (Pro import path only; default off for cloud copies).

### 17.5 Mandatory Desktop Security Gate tests (V2-03; status CONTRACT DEFINED)

Path traversal; absolute path; UNC; device path; ADS; reserved names; encoded traversal; Unicode collisions; symlink / junction / reparse escape; hard-link overwrite; TOCTOU replacement; duplicate names; case-insensitive clash; long paths; interrupted download; existing file overwrite; Hebrew / Russian / English names.

**Pass:** zero writes outside the archive root; zero overwrite of a different identity; digest mismatch never commits.

---

## 18. Permanent VAULT-01 lock — Enforcer + CI (V2-02, not now)

Today the lock exists only in this worktree. That is **insufficient**.

V2-02 first product commit on a clean `origin/main` worktree **must** (same PR, before other vault schema):

1. Move `apps/api/tests/office-vault-v2/vault-01-release-nogo.spec.ts` onto `main`.
2. Invoke it from `apps/api/scripts/run-ci-pure-tests.mjs` (it is not `*.pure.spec.ts` today — either rename to `*.pure.spec.ts` or add an explicit `npx tsx --test` line in `.github/workflows/ci.yml`).
3. Add `scripts/office-vault-01-release-nogo.mjs` and call it from `scripts/architecture-check.mjs` **unconditionally** (every `architecture:check`, every module).
4. Keep `.github/workflows/architecture-enforcer.yml` and the CI “Architecture Enforcer” step as they are; do **not** weaken existing RULE_* detectors.
5. Poison list must include equivalent mechanisms (CDC functions, SKIP LOCKED claims, xmin cursors, `setInterval` workers, Work Engine vault schedulers), not only exact VAULT-01 symbols.
6. Fail on migration filenames `304_*` / `305_*` / `306_*` and any `*office*vault*` SQL that creates triggers on CO tables.

Until those land on `main`, protection depends on Cursor instructions and this worktree — **stated limitation**.

---

## 19. Security acceptance matrix

Status vocabulary: **CONTRACT DEFINED** (this document) · **IMPLEMENTED** · **TESTED** · **VERIFIED**. Nothing below is PASS.

| # | Category | Threat | Expected behavior | Required protection | Test method | Acceptance | Stage |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Device authentication | Shared office key / stolen password on unknown PC | Device must enroll; unknown device denied | Device-bound refresh + Core user | Negative enroll without membership | Fail closed | V2-02 |
| 2 | Token theft / replay | Stolen access or old refresh | Access expires; refresh reuse revokes device | TTL, rotation, reuse detection | Replay old refresh | Device revoked, audit | V2-02 |
| 3 | Device revocation | Revoked device still archives | New grants/catalog fail; local files remain; signed URL residual ≤ TTL | Status check on every command | Revoke then grant | 403; library intact | V2-02/03 |
| 4 | Cross-tenant | Org B token reads org A | Empty/403 | `organization_id` from session | Isolated SQL + API | Zero rows | V2-02 |
| 5 | IDOR | Swap `file_asset_id` / `client_id` | Backend join rejects | Server-side ownership | Tampered grant body | 403/404 | V2-02 |
| 6 | Source authorization | Disabled source still listed | Source absent | Owner `enabled_sources` | Toggle source | Not in aggregate | V2-02 |
| 7 | Entitlement bypass | Price 0 / expired trial | No new cloud copies | `evaluateModuleEntitlement` | Existing entitlement specs unchanged | Same expected results | V2-02 |
| 8 | Signed URL scope/TTL | Listing, PUT, other keys, long TTL | GET one object ≤ 60s (max 120s) | `createSignedUrl` only | Try list/PUT/other key | Fail | V2-02 |
| 9 | Unsafe redirects | Grant URL redirects off allowlist | Desktop aborts | Host allowlist | 302 to evil host | No bytes saved | V2-03 |
| 10 | Credential leakage | Secrets in SQLite/logs/renderer | None present | DPAPI; log redaction | Disk + log scan | Zero matches | V2-03 |
| 11 | Path traversal | `../`, encoded, UNC, ADS | No write outside root | §17 | Security Gate suite | Zero escapes | V2-03 |
| 12 | Filesystem escape | Junction/symlink/reparse | Abort item | Handle + file-id | Security Gate | Zero escapes | V2-03 |
| 13 | Unsafe overwrite | Same sanitized name, different id | No clobber | Identity-based path | Two docs same name | Both kept | V2-03 |
| 14 | Malicious document | Macro / script / zip bomb | No auto-exec; no unzip by default | Preview sandbox | Fixture files | No execution | V2-03/04 |
| 15 | Content integrity | Wrong bytes / swapped object | No commit; keep previous good | Seal SHA-256 | Mutate object between grant and GET | Error; old file kept | V2-02/03 |
| 16 | Catalog completeness | Insert behind keyset | `incomplete` unless digest matches | §4.2 | Insert during scan | Not `successful` unless caught | V2-02/03 |
| 17 | Local encryption | Library copy to USB | Unreadable without transfer grant | Library key + DPAPI | Copy files | Cannot open | V2-03 |
| 18 | Multi-office isolation | Office A library opens B | Denied | Per-office key | Two orgs | Isolated | V2-03 |
| 19 | Library transfer | Move PC | New device enroll + wrap key | `issue_library_transfer_grant` | Transfer fixture | Opens on dest only | V2-03 |
| 20 | Installer authenticity | Tampered MSI | OS/Authenticode reject | Signed installer | Hash mismatch | Not counted; not run | V2-03 |
| 21 | VAULT-01 lock | CDC/worker/304–306 land on main | CI + Enforcer red | §18 | Add poison file in PR | Check fails | V2-02 |
| 22 | Business Logic Lock | CO save grows Vault writes | Forbidden | No CO path change | Query-count + existing specs | Unchanged expects | V2-02 |
| 23 | Performance Isolation | Archive starves accountants | Bounded + night window | §10 | Fixture traces | Budgets held | V2-05 |

---

## 20. Open items — NOT VERIFIED

1. **D5 BLOCKED (27.12.2026):** No authorized isolated non-production Storage environment. Probe **not executed**. Production objects were not touched. Option A remains **commercially accepted** and **not technically closed**. See §27.
2. Whether live DB has all annual RPCs 264/273 applied (catalog will use actual tables, not assumed RPCs).
3. Installer binary, Authenticode cert, update channel — absent on `main`; **not purchased**.
4. Standalone Pro checkout / module allowlist — **does not exist** on current organizations schema.
5. Windows mail-client attachment matrix (Outlook / Windows Mail / Thunderbird) — V2-03.
6. Performance numbers — no measurements in V2-01 (no production load). Traffic table in §24 is **volume**, not a currency forecast.
7. Whether Supabase can revoke a signed URL before TTL — **treated as no**; residual window = TTL.
8. Trusted Storage SHA-256 metadata — **not** assumed; ETag ≠ SHA-256.
9. VAULT-01 lock on live `origin/main` CI — **not shipped**; local worktree only.
10. Digest collision residual of COUNT+64-bit hash — astronomically low; **not** a snapshot isolation proof. Two matching live scans ≠ DB snapshot.
11. HTTP Range support on Storage signed GET — required for large-file resume; **NOT VERIFIED**.
12. Storage access logs as commercial proof of installer byte delivery — **NOT VERIFIED**; not used as billing evidence.

**Closed in V2-01 (were research blockers, now decided):**

- Archived clients: **include** within existing ACL (Owner OFFICE includes archived).
- Unassigned intake / entity_file_links: **out** of first adapters.
- Office-wide = Owner only; no new `office_vault.*` permissions unless product reopens RBAC.
- Content seal = hash-at-grant + vault-owned table; first seal may stream via API; reuse afterwards.
- Consistency = live reconcile + **identity digest bound** + ≤2 extra scans; no xmin; silent keyset skip is **not** success.
- History window + source-classified permanent docs.
- Cloud path = NodexPro HTTPS API + short signed GET; Desktop not vendor-locked.
- Device-bound credentials, not a shared office API key.
- Migration numbers: 304–306 forbidden; **307 taken by BUG-022**; V2 starts at **308+** after live re-check.

---

## 21. Blockers before VAULT-V2-02

1. Owner permission to start V2-02. **Not granted (D6).**
2. Re-baseline from **then-current** `origin/main` (today: `cca3bc88`; do not assume this SHA stays).
3. Land VAULT-01 NO-GO test + Architecture Enforcer hook on `main` **before** vault schema. This remains the **first V2-02 action**. Not done now.
4. Re-check migration registry; do not use 304–307.
5. Green Business Logic Lock suite on that baseline with **unchanged expected results**.
6. **D5** isolated Storage probe. **BLOCKED** until an authorized non-production Storage environment exists. Option A stays technically open. Do not probe production.

D3 and D4 are **owner-approved**. They are not V2-01 implementation work.

Not blockers for **closing V2-01 contracts:** installer binary, standalone checkout schema, performance numbers. D5 is a **verification blocker**, not a reason to start V2-02.

---

## 22. Owner decisions D1–D6 (approved 27.12.2026)

| ID | Topic | Owner status | Binding contract |
| --- | --- | --- | --- |
| D1 | Content seal | **Accepted Option A commercially**, subject to D5 | Hash-at-grant, `office_vault_file_seals`, streaming SHA-256, single-flight, no CO save path, no CDC, no worker. 2× bytes on first seal allowed. **Technically not closed** — D5 blocked. Fallback: §24.2 + §27.3. |
| D2 | Signed URL TTL | **Accepted** | Base **60s**, Owner max **120s**. No auto-raise. No instant revoke of issued URLs. Re-grant always re-authorizes. §7.2. |
| D3 | License org | **Approved** | Existing Core organization for accounting offices. Isolated standalone Core tenant with module allowlist for standalone Pro. Not a fake accounting office. §25. |
| D4 | Installer hosting | **Approved** | Private Storage + authorized signed installer grants. Commercial accounting **must not** rely on untrusted browser or Desktop confirmation. §26. |
| D5 | Storage verification | **BLOCKED — NOT VERIFIED** | Isolated probe required. No authorized isolated environment exists. Production objects not modified. Paid infra not created. §27. |
| D6 | Start V2-02 | **NOT STARTED** | Do not start product implementation. First V2-02 action remains Enforcer/CI NO-GO — **not now**. |

---

## 23. Release recommendation (this stage)

VAULT-V2-01 contracts include owner decisions D1–D4. D5 is **blocked**. D6 is **NOT STARTED**. **No product ship.**

| Gate | |
| --- | --- |
| V2-01 contract status | **COMPLETE** (owner approval recorded; D5 verification blocked) |
| V2-02 readiness | **NOT STARTED** |
| API deploy | **NO** |
| Web deploy | **NO** |
| Migration | **NO** |
| Desktop release | **NO** |
| CI changes | **NO** |
| Infrastructure changes | **NO** |
| Commit / push | **NO** |
| Start VAULT-V2-02 | **NO** |
| VAULT-01 | **PERMANENT RELEASE NO-GO** |

---

## 24. D1 Option A — traffic, load, and immutability fallback

**Owner accepted Option A.** Implementation still must not load a full file into API RAM, must stream SHA-256, must rate-limit per office and platform, and must not re-hash a confirmed unchanged version.

### 24.1 Volume (no invented currency)

Storage **egress** is the only quantity stated. Platform invoices are **not** priced here.

Assume archive payload **S** = sum of object bytes in the exportable set.

| Archive S | First-load API hash stream | First-load Desktop GET | First-load Storage egress | Monthly if 1% new/changed bytes | Monthly if 5% new/changed bytes |
| --- | --- | --- | --- | --- | --- |
| 10 GB | 10 GB | 10 GB | **20 GB** | 0.20 GB | 1.0 GB |
| 50 GB | 50 GB | 50 GB | **100 GB** | 1.0 GB | 5.0 GB |
| 100 GB | 100 GB | 100 GB | **200 GB** | 2.0 GB | 10 GB |
| 500 GB | 500 GB | 500 GB | **1000 GB** | 10 GB | 50 GB |

- **First load:** every identity is unsealed → 2× S Storage reads (API stream + signed Desktop GET). Render CPU hashes S bytes **once**, streaming. API RAM ≈ chunk size × concurrent hashes (default concurrency 4), **not** S.
- **Later monthly run, unchanged objects:** seal reused, file already local → **0** object bytes. Catalog metadata only.
- **Later monthly run, new/changed identity of size C:** 2× C (re-hash + download). Unchanged remainder 0.
- Churn percentages above are **illustrative sensitivity**, not measured customer data. Actual monthly C is unknown until production archives exist. Do not treat 1% / 5% as a forecast.

**Load bounds (must hold in V2-02/05):** office hash concurrency 4; platform hash cap below interactive NodexPro; night window Asia/Jerusalem; adaptive throttle; no N+1; no catalog hashing.

### 24.2 If Storage immutability cannot be proven (D5 open)

Option A is **commercially accepted** and **not technically closed**.

Safe behavior **without** changing the CO save path:

1. Seal key = `(organization_id, file_asset_id, storage_key, file_size, generation_or_etag?)`.
2. Before reuse: backend **HEAD/metadata** of the object (no full download). If size or ETag/generation differs from the seal → **invalidate** seal, stream-hash again.
3. If metadata has **no** generation and ETag is absent or known-composite: **do not claim immutability**. Still reuse the digest as “bytes the API hashed at T_seal”. Desktop GET is a **second independent read**. Digest mismatch detects replacement. Fail closed; keep previous good local file; item error; run not `successful`.
4. Do not treat `storage_key` as proof the bytes are unchanged.
5. No CDC, no xmin, no worker, no CO checksum column.

This detects out-of-band replacement **after the fact** via digest/size/ETag mismatch. It does **not** give a serializable snapshot of the object.

---

## 25. D3 — license organization (**approved**)

Existing tenancy is **organization-scoped**. `evaluateModuleEntitlement` already gates commercial modules by subscription/trial on an organization. `organizations` currently has **no** `kind` column.

### 25.1 Accounting office (NodexPro customer)

- License `office-vault` on the **existing** accounting `organizations` row.
- Free / Pro = Owner `module_plan_limits` / subscription status — not Desktop if-else.
- Devices, catalog, grants, library key are bound to that `organization_id`.
- No second organization. No fake clients.

### 25.2 Standalone Office Vault Pro (no NodexPro accounting subscription)

**Do not** create a dummy accounting office with empty CO clients as a licensing trick.

**Approved model (schema in V2-02, not now):** a Core organization with an explicit **module allowlist** (or `license_purpose = vault_standalone`) such that:

- `office-vault` may be entitled.
- Client Operations, Accounting Base, Payroll, DocFlow, Country Pack product modules evaluate **`not_entitled`** and do not appear in nav.
- No CO clients are required. Catalog sources other than Vault-local Pro features stay empty.
- Same device, grant, and library-transfer commands, same tenant isolation.

Until that allowlist exists, standalone checkout is **NOT VERIFIED** on current commerce.

### 25.3 Lifecycle

| Event | Behavior |
| --- | --- |
| Free → Pro | `office_vault.upgrade_pro` on the **same** org; `evaluateModuleEntitlement` becomes entitled/pro features from Owner config |
| NodexPro accounting subscription ends, Vault Pro remains | CO/accounting entitlements expire. Vault Pro subscription can remain on the same org **if billed as its own module**. New **cloud copies from CO sources** stop when the CO source entitlement/ACL no longer allows export. **Local library stays.** |
| NodexPro accounting continues, Vault expires | New cloud copies stop. Local files remain viewable/exportable (already contracted). |
| Several offices on one Windows profile | Separate libraries and DPAPI secrets per `organization_id`. No cross-open. Transfer grant is per office. |

Devices always belong to one `organization_id`. Library transfer wraps that office’s key to a newly enrolled device of the **same** org.

---

## 26. D4 — installer hosting (**approved**)

**Approved:** platform-private Storage bucket (existing Supabase Storage class) + NodexPro commands `office_vault.issue_installer` / `office_vault.confirm_installer_download` + later Authenticode. Same Export-API pattern as document grants: Desktop/browser never holds admin keys.

Commercial accounting **must not** rely on untrusted browser or Desktop confirmation. Server events only. Desktop telemetry is never the sole billing authority.

| Option | Cost (this stage) | Security | Download accounting | Scale | Updates | Extra deps |
| --- | --- | --- | --- | --- | --- | --- |
| **Private Storage + API grant (recommended)** | Uses existing Storage; **no purchase now** | Short signed GET; SHA-256 in grant aggregate | Intent vs confirm; idempotent `issue_id`; auto-update **not** counted | Same as document bytes | Separate `issue_update` channel, signed, version-monotonic | Authenticode cert **later** (not bought now) |
| GitHub Releases | Free/public | Weak metering; impersonation risk if unsigned | Cannot reliably bill 3rd download | Fine for public | Possible; downgrade risk | Not tenant-safe |
| Vercel static | Unknown bandwidth; not for large MSI | Edge CDN | Poor commercial events | Poor for GB installers | Weak | Wrong product |
| Render disk | Ephemeral / not a CDN | Worse | Poor | Poor | Poor | Forbidden as source of truth |

**Commercial events (server-owned):**

| Event | Counts as paid download? |
| --- | --- |
| `issue_installer` (intent) | No |
| Retry of same `issue_id` | No |
| Auto-update `issue_update` | No |
| `confirm_installer_download` first success per `issue_id` | Yes (3rd+ according to Owner price; initial price **0**) |
| Desktop “I downloaded it” | **No** — untrusted |

**Honest limit:** a browser finishing every byte is **not** provable on Storage signed GET. NodexPro can prove it **issued** a grant and received an idempotent confirm (or, later, a Storage access log if the provider exposes it — **NOT VERIFIED**). Do not bill twice for the same `issue_id`.

**Authenticity (V2-03 ship gate, not V2-01):** Authenticode publisher cert (OV/EV) is **not** in this repo and **must not be purchased in this stage**. Until then: TLS + grant SHA-256 of the MSI. OS “unknown publisher” is expected. Downgrade: signed manifest with monotonic `version` + hash; client refuses lower version.

User always downloads via NodexPro (web or in-app), not a raw public bucket listing.

---

## 27. D5 — Storage verification (27.12.2026)

### 27.1 Result: BLOCKED — NOT VERIFIED

The isolated Storage probe was **not executed**.

Owner rule: execute only in a suitable **authorized non-production** environment. If none exists → **STOP**. Do not modify production objects. Do not create paid infrastructure.

### 27.2 Environment search (this verification)

| Candidate | Finding |
| --- | --- |
| Authorized isolated non-production Supabase Storage project / bucket | **Not present.** No owner-provided non-prod Storage credentials in this session. |
| `supabase/config.toml` local Storage stack on live main | **Absent** (`nx-bug-019-fees-go` / `origin/main` `cca3bc88`). |
| docker-compose MinIO / local Storage | **Absent** on that worktree. |
| Resilience isolated Postgres (lab port used historically) | **SQL only.** Not object Storage. Does not answer generation / ETag / Range / signed URL questions. |
| Diagnostics R2 | Different product class; must stay isolated from backups. **Not** the document Storage used by `file_assets`. Not a valid D5 target. |
| Live document Storage (Supabase Storage used by production `file_assets`) | **Forbidden.** Do not upload, overwrite, delete, or HEAD production objects for this probe. |

HEAD size and ETag from production were **not** collected. They would not be cryptographic proof of immutability even if collected.

### 27.3 Probe checklist — all unanswered

| Check | Result |
| --- | --- |
| Object generation identity | **NOT VERIFIED** |
| ETag semantics | **NOT VERIFIED** |
| Object immutability | **NOT VERIFIED** |
| Conditional GET / If-Match | **NOT VERIFIED** |
| Signed URL expiration behavior | **NOT VERIFIED** (contract still 60s / max 120s) |
| HTTP Range support | **NOT VERIFIED** |
| Object replacement under the same `storage_key` | **NOT VERIFIED** |
| Seal invalidation | **NOT VERIFIED** |
| Hash/download race protection | **NOT VERIFIED** (fail-closed digest remains the residual detector) |

**Do not treat HEAD size and ETag alone as cryptographic proof of immutability.**

### 27.4 Reliable seal reuse cannot be proven

Until an authorized isolated probe runs, **do not claim seal reuse as a technical guarantee**.

**Safe alternatives (no paid infra, no production writes, no CO save-path change):**

| Alternative | Cost | Limitation |
| --- | --- | --- |
| **A-open (default until D5)** | First identity: 2× object bytes (API hash stream + Desktop GET). Later unchanged identity: 0 object bytes **only if** seal is reused as “bytes hashed at T_seal” and Desktop digest still matches. | Not a serializable snapshot. Detects replacement **after the fact**. HEAD size/ETag is a **hint**, not a seal. |
| **A-no-reuse** | 2× object bytes on **every** grant, including unchanged identities. Extra Render CPU. | Highest infra cost. Eliminates stale-seal reuse risk. Still fail closed on digest mismatch. |
| Versioned `storage_key` per upload | Would avoid overwrite races | Requires CO upload-path change. **Forbidden** unless the owner reopens the Business Logic Lock. |
| Provider object-lock / object versioning | Unknown; typically paid | **Forbidden this stage.** Do not create paid infrastructure. |

**Additional costs if reuse stays unproven:** monthly infrastructure traffic stays closer to 2× C for every grant, not 0 for unchanged identities. That extra hash-stream traffic is **infrastructure**, never commercial billable usage (§31).

**D1 remains commercially accepted.** Implementation of Option A in V2-02 must ship with §24.2 + this fallback. **Do not mark D5 VERIFIED.**

The previously defined isolated probe procedure (upload `probe/vault-d5`, HEAD, If-Match, overwrite, signed GET expiry, Range, hash-then-replace) remains the procedure **when** an authorized isolated bucket exists. It is **not** run now.

### 27.5 Isolated Free-tier path (identified 28.12.2026; probe still NOT VERIFIED)

A hosted isolated probe is **possible at $0** without changing the production paid subscription, **if** the owner creates it. This session did **not** create a project, did **not** buy infrastructure, and did **not** probe production.

Public Supabase billing (https://supabase.com/docs/guides/platform/billing-on-supabase, https://supabase.com/pricing), retrieved 28.12.2026:

| Fact | Status |
| --- | --- |
| Free plan exists | **Public docs:** $0/month, 1 GB file storage, 5 GB egress, 50 MB max upload, 500 MB database, 2 active Free projects per Owner/Admin across organizations, pause after 1 week inactivity |
| Same organization as production | **Forbidden for this probe.** Plans cannot be mixed in one organization. A Free project inside a Pro org is not available. |
| Separate Free organization | **Required.** New org, Free plan, empty project, private bucket, synthetic objects only. Does not change the current paid org subscription **if** it stays a different organization. |
| Owner already has 2 active Free projects | **NOT VERIFIED** for this account. If both slots are used, a slot must be paused/deleted first, or D5 stays blocked. |
| Production org plan / project count | **NOT VERIFIED** in this session. |
| Local `supabase` Storage / docker-compose MinIO on live main | Still **absent**. Local file-backend ETag is MD5 or mtime/size — **not** equivalent to hosted managed Storage. Do not treat a local file backend as D5. |
| Diagnostics R2 / resilience Postgres | Still **not** valid D5 targets. |

**Owner actions to unblock D5 (owner creates; agent does not):**

1. In the Supabase dashboard, create a **new organization** on the Free plan. Do not add a project to the production org.
2. Create one empty project in that org. Do not attach production DNS, production keys, or client data.
3. Create a private bucket (suggested name `vault-d5-probe`). Upload only synthetic bytes (`probe/vault-d5-*`), well under 50 MB.
4. Give the implementing agent **only** that project's URL + anon/service keys for the probe org, never production `service_role`.
5. After the probe: delete objects, delete the bucket, delete the project, delete the empty org.

**Expected cost:** $0 if a Free slot exists and usage stays inside 1 GB storage / 5 GB egress. Pause after 7 days of inactivity is acceptable after the probe. **Do not** upgrade that org to Pro for D5.

**What D5 still cannot claim until that probe runs:** generation identity, ETag semantics, immutability, If-Match, signed URL expiry, HTTP Range, same-key replacement, seal invalidation, hash/download race. Literature about Range / CDN If-Match is **not** a substitute for the NodexPro Storage class probe.

Until then, V2-02 (when separately authorized) must ship Option A with **A-open** or **A-no-reuse**. Seal reuse is not a proven mechanism. Digest mismatch still fail-closed. No CO save-path change.

---

## 28. Catalog completeness — guarantee and limits (confirmed)

**Guarantee (what success means):** at `office_vault.finalize_run`, Desktop’s received identity set (count + hash of `(source_key, document_id, file_asset_id, version_identity)`) equals the backend’s **live exportable identity digest** computed by one tenant-scoped aggregate SQL per enabled source. Required items for that digest are either locally present at that identity or were downloaded with a verified seal. No unsafe filesystem skip.

**Not a guarantee:** a serializable / MVCC database snapshot held across pages. Two live scans that happen to match **without** equaling the server digest are **not** completeness. xmin/CDC/worker are still forbidden.

| Event during a run | Protocol |
| --- | --- |
| Concurrent insert | End digest changes → extra scan (max 2) or `incomplete` |
| Concurrent update / new version | Version is in the identity; mismatch → extra scan or `incomplete` |
| Concurrent delete / ACL shrink | Identity leaves the set; completeness vs **end** digest |
| Insert then delete before finalize | Not promised |
| Version change **during** a file download | Digest/size fail; keep previous good local; item error; run not successful if that identity remains required |
| Rights change | New grants fail; catalog pages follow live ACL |

`last successful archive` advances **only** on `successful`. `incomplete` does not.

---

## 29. V2-02 readiness plan (do not execute now)

1. Check live `origin/main` SHA (do not assume `cca3bc88`).
2. Create a **clean** worktree from that SHA. Do not use `nx-office-vault-01`. Do not copy VAULT-01 product files.
3. Carry **only** `docs/office-vault/VAULT-V2-01-CONTRACTS.md`, `apps/api/tests/office-vault-v2/vault-01-release-nogo.spec.ts`, and the Cursor rule — plus Enforcer/CI wiring.
4. Re-read the migration registry. Forbidden: 304–306. Taken: 307. Next free: **308+** only if still free.
5. Freeze Business Logic Lock expected results from that baseline.
6. Run entitlement, download guard, period-lifecycle, Smart Archive RBAC, CO documents/annual/capital specs — **do not change expects**.
7. Integrate NO-GO into `scripts/architecture-check.mjs` **and** `.github/workflows/ci.yml` so **every** `main` push/PR fails if VAULT-01 artifacts or equivalent CDC/xmin/SKIP LOCKED/archive-worker mechanisms appear — including unrelated module releases.
8. Prove the lock: a throwaway branch with a forbidden filename must fail CI/Enforcer; then discard the branch.
9. **Only then** V2 server implementation (schema 308+, aggregates, commands).

This list is a plan. **Not executed in V2-01.**

---

## 30. Implementation status of security contracts

Every mechanism in §8 of the owner order remains **CONTRACT DEFINED**, not IMPLEMENTED / TESTED / VERIFIED. Presence of this document is not a PASS.

---

## 31. Usage Ledger contract (V2-02 schema; not now)

Per-organization **Office Vault Usage Ledger**. Technical consumption only. **Not** independent financial truth.

**Accounting Base** owns invoices, payments, balances, revenue, and profitability postings. Existing `organization_module_subscriptions` / `module_plans` / `module_plan_limits` own commercial entitlement. The ledger records meters and reservations so those systems can be posted — it does not replace them.

### 31.1 Two measurement families (never mixed)

**Commercial usage** (customer-facing allowance / billable):

| Meter | Meaning |
| --- | --- |
| `logical_document_bytes_delivered` | Unique document/version identity bytes counted once per successful verified delivery |
| `unique_document_version_identity` | `(file_asset_id, version_identity)` counted once in the period |
| `initial_archive_usage` | First successful archive of identities not previously delivered to that org |
| `monthly_incremental_archive_usage` | New or changed identities in the billing month |
| `billable_usage` | `max(0, commercial_bytes − free_allowance − prepaid_paid_allowance)` after Owner policy |
| `free_allowance` | Owner-configured monthly GB (may be 0) |
| `paid_allowance` | Owner-configured prepaid paid GB for the org/plan |

**Infrastructure usage** (internal; never charged to the customer as archive GB):

| Meter | Meaning |
| --- | --- |
| `storage_egress_bytes` | Provider egress, if measurable |
| `api_hash_stream_bytes` | Bytes streamed through the API for SHA-256 at grant |
| `desktop_download_bytes` | Signed GET bytes (including incomplete transfers when known) |
| `retry_count` | Grant or GET retries |
| `interrupted_download_count` | Transfers that did not commit |
| `repeated_grant_count` | Re-issues of the same logical grant |
| `compute_cost_estimated` / `compute_cost_actual` | Render hash CPU and related |
| `infra_cost_estimated` / `infra_cost_actual` | Money, backend-owned |
| `cost_basis` | `measured` \| `estimated` \| `allocated` |

**Forbidden:**

- Charge customers for internal hashing traffic (`api_hash_stream_bytes`).
- Double-charge retries or repeated signed URL requests for the same `grant_id` / `issue_id`.
- Trust Desktop telemetry as the sole billing authority.
- Treat Storage HEAD size/ETag as commercial proof of delivery.
- Create a parallel financial ledger outside Accounting Base.

### 31.2 Server-authoritative accounting and reconciliation

Authority is the **API + tenant-scoped ledger rows**, not Desktop.

Protocol (one command = one write path; after each command a refreshed vault aggregate):

1. **Reserve (atomic)** before `office_vault.issue_file_grant` / `issue_installer` mints a signed URL. Reservation key = `(organization_id, grant_id)` unique. Concurrent grants serialize on the org quota row. If remaining commercial allowance < requested logical bytes → **no URL**, `quota_exhausted`.
2. **Idempotent re-issue:** the same `grant_id` reuses the existing reservation. It does not stack commercial bytes.
3. **Expire:** reservation TTL ≥ signed URL TTL + bounded grace. Expired unused reservations release quota. Reconciliation job is a **command/RPC**, not a VAULT-01 worker / CDC / SKIP LOCKED archive queue.
4. **Confirm is not trusted alone.** `confirm_file_grant` / `confirm_installer_download` is an input. Commercial `logical_document_bytes_delivered` posts only when: reservation exists, identity is unique for the period, digest/size matched **or** installer confirm is first success per `issue_id`, and the server accepts the event. Desktop “done” without a reservation is ignored.
5. **Hash stream** posts only to infrastructure meters.
6. **Retries / interrupted GET** post only to infrastructure meters. They do not increase `billable_usage`.
7. **Monthly close:** one tenant-scoped reconciliation command per org. Sums reservations, confirms, expiries, infra meters. Outputs `measured` / `estimated` / `allocated` flags. If per-organization Storage egress **cannot** be verified from the provider, `storage_egress_bytes.cost_basis = estimated|allocated` and must never be copied into `billable_usage`.
8. **Financial posting:** only through existing subscription / pricing commands into **Accounting Base**. Usage Ledger never holds ILS balances.

### 31.3 Cost basis honesty

| Basis | When allowed |
| --- | --- |
| `measured` | Provider or NodexPro meter is tenant-scoped and verified |
| `estimated` | Formula from logical bytes × configurable infra rates / FX; labelled estimated |
| `allocated` | Shared platform egress split by configurable key; labelled allocated |

If exact per-organization Storage egress cannot be verified — **state that**. Do not present allocated cost as measured usage.

---

## 32. Quota enforcement contract

Owner-configurable thresholds (defaults below; **not hardcoded** as product constants in V2-02):

| Threshold | Default | Effect |
| --- | --- | --- |
| Warning | **80%** of commercial allowance | Aggregate `quota_warning`; UI banner from backend |
| Warning | **90%** | Aggregate `quota_critical` |
| Limit | **100%** | `quota_exhausted`; **pause new archive downloads** per Owner policy |

Policy at 100% (Owner-configurable; initial: pause new cloud copies, do not auto-upgrade, do not auto-charge overage):

- New `issue_file_grant` fails closed with `quota_exhausted`.
- Previously saved **local** documents remain accessible (Business Logic Lock analogue: local library is not revoked).
- An archive run stopped because of quota exhaustion is **`incomplete` / error**, **never** `successful`. `last successful archive` does not advance.
- No silent upgrade from Free to Pro.
- No automatic unexpected overage charge without prior Owner/org authorization (an explicit paid-overage entitlement on the org).

**Concurrency / integrity:**

- Atomic quota reservation **before** signed URL issuance (same DB transaction as the grant row).
- Concurrent grants: one remaining-byte update; second grant sees reduced remainder.
- Idempotent usage accounting on `grant_id`.
- Reservation expiration and monthly reconciliation (§31.2).
- Repeated signed URL requests for an existing `grant_id` do not create a second reservation.

Frontend does not compute remaining GB. The vault aggregate supplies `allowance_bytes`, `used_bytes`, `reserved_bytes`, `remaining_bytes`, `threshold_state`, `download_paused`, `disabled_reason_key`.

---

## 33. Pricing configuration contract

Platform Owner controls all commercial numbers. **Do not hardcode** GB thresholds or prices in API/Desktop.

| Control | Storage |
| --- | --- |
| Free monthly GB allowance | `module_plan_limits.limit_code` (e.g. `vault_free_monthly_gb`) |
| Paid GB tiers | `module_plans` rows + limits |
| Price per tier | `module_plans.price_amount` (ILS) |
| Optional price per additional GB | Owner plan limit / platform pricing row |
| Initial archive allowance | plan limit `vault_initial_archive_gb` |
| Initial archive price | plan amount or Owner override |
| Organization-specific overrides | existing commercial-controls / org subscription commands |
| Discounts | existing Owner discount commands — not a new engine |
| Global monthly infrastructure budget | Owner vault-ops aggregate (platform setting), not a customer invoice |
| Organization-specific usage limits | org override on the same limit codes |

**Initial zero-price configuration is required:** `price_amount = 0`, global module **OFF**, Free/Pro plans may both be 0 ILS until the Owner sets otherwise. Price `0` is **not** an entitlement bypass (`evaluateModuleEntitlement` unchanged).

**Cost simulator (backend-owned):** command `office_vault.simulate_cost` (Platform Owner). Inputs: configurable infrastructure rates, included provider allowances, exchange rates, compute expenses, desired margin, archive size, churn band. Output aggregate: estimated infra, allocated vs measured flags, suggested list prices. **No** frontend formula. Simulator does not persist invoices.

Financial calculations remain backend-owned. Use existing subscription, pricing, and Accounting Base mechanisms.

---

## 34. Platform Owner integration contract

Canonical catalog: `public.modules` as already listed by `buildOwnerModulesListAggregate`. Filter `isOwnerModulesCatalogRow` (not `is_system`; hide `income`).

**V2-02 seed (not now), isolated from other modules:**

```
modules.code            = 'office-vault'
modules.name            = 'Office Vault'
modules.is_system       = false
modules.is_sellable     = true
modules.is_active       = false          -- global OFF
module_plans            = free + pro, price_amount = 0, currency = ILS
```

Existing UI:

- List: Platform Owner → Modules (`/platform-owner/modules`). No new sidebar item.
- Toggle: existing `set_module_global_activation` (already refuses `is_system`).
- **Open** already navigates to `/platform-owner/modules/:moduleCode`. For `office-vault` that **is** Office Vault management.
- Detail tabs: extend `buildOwnerModuleDetailTabs` **only** when `moduleCode === 'office-vault'`. Do not alter `client-operations` reporting-calendar tab or other modules.

**Office Vault management aggregate** (one screen = one aggregate; extra tabs from that aggregate):

| Contract surface | Backend owns |
| --- | --- |
| Free / Pro plans | `module_plans` + limits |
| Feature entitlements | `module_plan_limits` / entitlement flags |
| Source configuration | enabled adapters; first adapter CO only |
| Connected organizations | org subscriptions + activation |
| Devices | enrolled / revoked devices |
| Installer downloads | issue vs confirm counters (§26) |
| Installations | first-seen install events (server) |
| Activations | entitled+activated orgs |
| Archive usage | Usage Ledger commercial meters |
| Revenue | Accounting Base + existing commercial controls |
| Infrastructure costs | Usage Ledger infra meters with cost_basis |
| Profitability | backend: revenue − measured/estimated/allocated infra; UI renders |

Do not change other module configurations. Do not stitch extra GETs. After every Owner command: full refreshed module detail aggregate.

---

## 35. Client Operations toolbar contract

**Surface:** existing Client Operations route header (`ClientOperationsAppHeader` + `nx-co-app-header__end-cluster`), not a new chrome, not the sheet formatting toolbar, not the reporting table.

**Button:** Office Vault entry. Visible whenever the CO registry chrome is visible.

| Locale | Label |
| --- | --- |
| Hebrew | ארכיון |
| Russian | Архив |
| English | Archive |

Existing task-list control: `nx-co-app-header__todo-btn` / `t('clientOperations.todo.list')` (HE `רשימת משימות`, EN `ToDo List`). Workspace selector option HE `משרד` is the **משרד** control in this header.

**Position (Hebrew RTL):** between **משרד** (workspace selector) and **רשימת משימות**. Respect RTL and the selected language so the visual order stays “workspace — Archive — task list” in HE (inline-start → inline-end of the end cluster as designed for RTL). LTR (EN/RU): same logical order, mirrored by CSS `direction`.

**Visual:** same family as `nx-co-app-header__todo-btn` (height **36px**, radius **6px**, font 14px / 700). Archive and task-list buttons **equal width** (shared pair: `minmax` / two-column grid so the longer label — HE `רשימת משימות` — sets both widths).

**Compact toolbar (mandatory):**

- Single-row header at **1280, 1366, 1440, 1920** px.
- No horizontal scrollbar. No horizontal overflow.
- Preserve **all seven** filing KPI cards (`CLIENT_OPERATIONS_REPORTING_KPI_IDS`: vat, income_tax, income_tax_deductions, national_insurance_deductions, payroll, annual, capital_declaration). `payments_outstanding` stays off this strip (existing rule).
- Preserve readability, header height, and responsive element widths.
- No hidden KPI cards.
- No changes to the reporting table, filters, reporting periods, or existing business logic.

Frontend only **renders** backend-provided button state (§36). Labels from i18n keys supplied/authorized by the aggregate (`label_key`). Russian `ru.json` currently has **no** `clientOperations.todo` tree — V2-02 must add `Archive` / task-list RU strings without changing other copy.

### 35.1 Viewport risk (report before design change)

Measured from current CSS (not a live pixel run; **no UI was changed in this stage**):

- Header is `grid: auto minmax(0,1fr) auto` with KPIs in the centre slot (`repeat(7, minmax(0,1fr))`).
- Existing wrap of KPIs to row 2 is `@media (max-width: 980px)` — **below** the required test widths.
- Tightest required case: **1280px**, Owner workspace selector visible (up to 240px), Hebrew labels, equal-width Archive + `רשימת משימות`.

**Contracted compaction (implementation in V2-02, not now):** shrink title `max-width`, workspace `max-width`, button horizontal padding, and KPI label font **without** wrapping the header, without hiding KPIs, without a horizontal scrollbar.

**If 1280px Owner+HE still overflows after that compaction:** **STOP** and report the conflict. Do not drop KPI cards. Do not wrap to two rows at 1280–1920. Do not change the reporting table.

This stage does **not** pixel-test 1280/1366/1440/1920 in the browser because no UI is implemented.

---

## 36. Office Owner exclusive authorization contract

Office Vault is **office Owner only**. Admin is **not** Owner (`roleHasOfficeClientAccess` / `roleIsOwner` already encode this).

| Actor | Button | Access |
| --- | --- | --- |
| Office Owner, when backend permits | Visible, **enabled** | Management, installer download, device registration, catalog, grants, usage/subscription |
| Admin and every other employee | Visible, **disabled**, lock icon | None |

Hebrew tooltip (backend `disabled_reason_key`): `הגישה לארכיון זמינה לבעל המשרד בלבד`  
English / Russian: same key, translated for the selected application language. Frontend **does not** hardcode role checks to decide enablement.

**Backend (every Office Vault operation):**

1. Authenticated Core user + membership in `organization_id` from the session (never from the client body as authority).
2. `roleIsOwner(role_code)` — Admin/Staff/Viewer denied.
3. `evaluateModuleEntitlement` for `office-vault` (`active` / `trialing`; price 0 is not a bypass).
4. Global `modules.is_active` for `office-vault`.
5. Device enrollment where the command requires a device.
6. Tenant isolation, RLS, audit on critical writes.

**Aggregate (CO registry / vault chrome) supplies:**

```
office_vault_entry: {
  visible: true,
  enabled: boolean,
  lock_visible: boolean,
  label_key: string,
  disabled_reason_key: string | null,
  allowed_actions: string[]
}
```

Frontend only renders that block. Direct URL navigation, raw API calls, modified frontend state, or copied identifiers **must not** bypass authorization (403/404, empty aggregate, no grant).

---

## 37. Architecture lock (re-asserted)

Preserve **Core → Commands → Aggregate → UI**.

- No generic PATCH as the write path.
- No hidden GET writes.
- No stitched reads for one screen.
- No frontend business logic / domain meaning.
- No N+1.
- Tenant isolation, RBAC, RLS, Audit.
- Accounting Base owns financial truth.
- Country Pack owns legal rules.
- Work Engine owns platform orchestration.
- DocFlow owns secure delivery.
- Business Logic Lock is mandatory.
- No changes to approved existing business behavior.
- Permanent VAULT-01 NO-GO: do not merge, copy, commit, push, or release VAULT-01. Migrations **304–306** permanently forbidden. Live registry re-checked §0.1.

---

## 38. V2-02 readiness status (27.12.2026)

**NOT STARTED.**

| Item | Status |
| --- | --- |
| Owner D6 | **NO** — do not start |
| Enforcer + CI VAULT-01 NO-GO on `main` | **Not done** — remains the **first** V2-02 action, before product schema |
| Product schema 308+ | **Not started** |
| Platform Owner `office-vault` row | **Contract only** |
| Usage Ledger / quota / pricing | **Contract only** |
| CO toolbar Archive button | **Contract only** |
| Office Owner authorization | **Contract only** |
| D5 Storage probe | **BLOCKED** — Free isolated org path identified §27.5; probe not executed |
| Commercial Release Gate (§39) | **CONTRACT DEFINED** — unsigned internal-only until gate; cert not purchased |
| Commit / push / API deploy / web deploy / migration / Desktop / CI / infra | **NO** |

This document is the full V2-01 contract set after final owner approval. No further general architecture audit. No V2-02 work until a separate owner order.

---

## 39. Commercial Release Gate — digital signature (owner clarification 28.12.2026)

**CONTRACT DEFINED.** Not purchased. Not implemented. Not a reason to start Desktop (V2-03) now.

A commercial Office Vault release (installer offered to offices, counted activations, paid or zero-price production distribution) is allowed **only** when this gate is complete. Unsigned builds are allowed **only** for internal testing.

| Requirement | Binding rule |
| --- | --- |
| Publisher signature | Trusted publisher certificate. **Do not buy the certificate in this stage.** |
| Authenticode | Required on the commercial installer and on shipped executables. |
| Signed installer | MSI/setup binary signed. |
| Signed executables | Application binaries and helpers shipped with the installer are signed. |
| Trusted timestamp | Signature includes a trusted timestamp so expiry of the cert does not invalidate already-shipped signed builds. |
| Signed updates | Update packages use the same publisher identity. Channel is authorized signed grant (§26). |
| Anti-downgrade | Monotonic signed version + hash. Client refuses a lower version. |
| Defender / SmartScreen | Commercial candidate is checked against Microsoft Defender and SmartScreen before offering it to offices. |
| False AV positives | Check known antivirus false positives on the signed build. **Do not promise** that every antivirus warning disappears even with a valid signature. |
| Browser confirmation | Not proof that every installer byte was received. Not a commercial completion event. |

Retries of the same `issue_id` and automatic updates are **not** billed again (§8, §26). Download, installation, and activation remain separate metrics.

This gate does **not** authorize V2-02, V2-03, certificate purchase, or Desktop implementation. It is a ship constraint for a future commercial release.
