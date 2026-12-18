# Close I–III — production SQL applied; API+Web pending Render deploy

Date: 2026-12-18. Migrations **287** and **288** are applied in production. Repair **№6002** is **not** executed.

## 1. SQL

| File | SHA256 | Production |
| --- | --- | --- |
| `supabase/migrations/287_resilience_04_05_rpcs.sql` | `37EEF5C8709D36059ED66CCA982BA761F10A686439E903DD8081B891FBA5D287` | applied |
| `supabase/migrations/288_client_operations_registry_live_rows.sql` | `E1796FB122938DE2FAC820A1EC4B05E0BD3E28DFA7985C16236641AFE15731DA` | applied |

## 2. Known 03A exception — credit №6002

**№6002 is a test document.** It is a **known 03A exception**. Production repair is **not** executed and is **not** planned. Legal document totals stay as issued. Isolated lab proof of a net-100 archive+repost path is not a production write.

## 3. 288 returned aggregate after concurrent upsert CAS reject

The command aggregate is **not** taken from the live upsert result. After persist, the mutated client is rematerialized from the database (`onlyClientIds`) and spliced into tenant-scoped live neighbors. KPI uses that rematerialized set. `upsertClientOperationsRegistryLiveRow` is a live-table write-through; its CAS reject (`updated_at < observed_at`) only prevents a slower rematerialize from overwriting a newer same-client live row. GET remains read-only and rematerializes from DB. No extra GET write, no N+1, no frontend business logic.

## 4. Release contents (this commit)

- 287: display-bounded AB journal + SQL-complete financial totals (active+finalized, per currency); leases; DLQ requeue; grouped Work Engine counts
- 288: tenant-scoped live registry rows; GET read-only; command CAS replace + observed-at upsert
- API + Web: journal pager, registry incremental refresh, scheduler leases, posting-with-summaries

Recovery Assistant, NXB1 restore scripts, web `dist`, and unrelated diagnostics/backup changes are **not** in this commit.

## 5. Remaining

1. Render API+Web deploy of this commit SHA (not started here).
2. Do **not** redeploy `49a45ca5`.
3. Do **not** run №6002 repair.
