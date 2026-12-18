# Architecture Enforcer — 33 NEW ERROR classification (baseline untouched)

Run: `node scripts/architecture-check.mjs check`  
Result: `New violations: 33 error(s), 190 warning(s).` Baseline file not modified.

## Verdict

| Class | Count | Action |
| --- | --- | --- |
| False positive (detector) | 24 | Fix `architecture-enforcer.config.mjs` patterns. Do **not** add to baseline. |
| Real architecture | 9 | UI/command-flow fixes below. No design or VAT/NI/fee logic change. |

Missing 33rd row vs parser dump: `ClientWorkspacePanel.tsx:59` `kind === 'status'` (same signature as line 87).

## False positives — detector, not product debt

1. **RULE_E `kind === 'status'`** (WorkspacePanel 59/87) — icon variant for CSS class, not domain status.
2. **RULE_E `profileSaveState.status` pending/saving/saved** (695/697) — save chrome. Extend presentational allow (`saving|saved|pending|idle`).
3. **RULE_E `e.code === 'document_file_unavailable'`** (Documents 70) — i18n mapping of API error code.
4. **RULE_E `d.actions.can_send`** (Documents 558) — render backend `actions` flag (dumb UI).
5. **RULE_E `auth.status === 'authenticated'`** (Annual 148) — Core session, not tab domain.
6. **RULE_E `annualTab.visibility.show_working_status && annualTab.status.label_key`** (826) — backend visibility/label.
7. **RULE_E `!isAnnualBoard && annualTab.status.label_he`** (926) — render backend label.
8. **RULE_E `unknownCommand \|\| status === 404`** (638) — HTTP error mapping.
9. **RULE_C `update_profile` / `update_client_office_status`** (Workspace 517/620) — already `.../profile/commands/<name>`. Detector only matches `Commands(` or path **ending** `/commands`. Fix: `/\/commands\//`.
10. **RULE_C reveal-software-secret** (Accounting 983) — operational reveal, same class as `reveal-payment-secret`. Add to `allowedOperationalWriteEndpoints`.
11. **RULE_B `GET async () => {` / `GET () => {`** (Workspace 618, Accounting 1988, Annual 486, Accounting 2271) — parser treats IIFE/`fetchSignedFileBlob` as GET. Not extra aggregate reads.
12. **RULE_B `GET url`** (Annual 497) — `fetchSignedFileBlob(url)` matches `/fetch/`. Operational signed-URL blob.
13. **RULE_D `setRevealSecretBusy` / `setRevealedSecretValues`** — ephemeral UI, add to `allowLocalStateSetters`.
14. **RULE_D `setRowFileOps` / `setOpenKeys`** — upload progress / accordion. Add setters to allowlist (`setOpenKeys` like `setOpenSection`).

## Real — prepare without baseline hide

| # | Where | Rule | Fix (no design change) |
| --- | --- | --- | --- |
| R1 | WorkspacePanel 634 | full case after command | `update_client_office_status` already returns full case. Replace `setLocalWorkspace(prev => ({...prev, client: merge}))` with `setLocalWorkspace(updated)`. |
| R2 | Annual `statusBadgeClass` 100–106 | RULE_E | Stop mapping `row.status === 'completed'\|'missing'` to CSS. Add `badge_class` (or reuse existing `receipt_mark` / `show_missing_badge` for non-capital) on annual aggregate row. UI: `className={row.badge_class}`. |
| R3 | Annual 323 GET case on 409 | RULE_B | Command 409 body must include the current aggregate. UI retries from that body; delete extra `GET moduleClientOperationsCase`. |
| R4 | Annual `mayRetryAnnualCommandAfterVersionConflict` | RULE_E | Move retry-eligibility to command result (`can_retry: boolean` from backend). UI: `if (!out.can_retry) throw`. |
| R5 | Annual `setOptimisticReceived` 364/373/380 | RULE_D | Remove optimistic map. Toggle waits for returned case (`applyReturnedCase` only). Same checkmarks, one extra round-trip wait. |
| R6 | Accounting `normalize-draft` POST 1995 | hidden write | Keep as operational non-truth **or** fold into accounting command. Do not stitch draft totals on the client (already uses API `out.income_source_items`). |

## Prepared detector patch (not applied, not a baseline edit)

```js
allowedCommandEndpointPatterns: [/Commands\(/, /\/commands\//i],
allowedOperationalReadEndpoints: [ /FileOpen/i, /HistoryExport/i, /reveal-payment-secret/i, /AnnualFileOpen/i ],
allowedOperationalWriteEndpoints: [ /Upload/i, /request-code/i, /verify-code/i, /reveal-payment-secret/i, /reveal-software-secret/i ],
presentationalConditionAllowPatterns: [
  /isOpen|open|busy|loading|error|hover|focus|selected|expanded|collapsed|saving|saved|pending|idle/i,
  /className|style|theme|dark|light|kind ===/i,
],
allowLocalStateSetters: [ /* existing */, 'setRevealSecretBusy', 'setRevealedSecretValues', 'setRowFileOps', 'setOpenKeys', 'setProfileSaveState', 'setOfficeStatusBusy' ],
```

Do not add the 33 signatures to `architecture-baseline.json`.

## Phase I close (2026-12-18)

R1–R5 shipped. Detector FPs patched with `scripts/architecture-enforcer.patterns.spec.mjs`. Baseline **not** written.

R6 and the other Accounting Settings NEW errors (block-modal GET, vehicle-fleet item-modal GET, modal-visibility POSTs) move to **`docs/resilience/ae-accounting-settings-next-stage.md`**. Not absorbed into baseline.
