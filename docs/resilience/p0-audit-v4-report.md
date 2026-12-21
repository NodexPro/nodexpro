# NodexPro P0 audit V4 — результаты

База: `1213a7bc02af302b3f7576091ab5ffe5865478c8`  
Накопительный patch: P0 + V2 + V3 + V4.  
SQL 304: не применялся.  
Commit / push / deploy: не выполнялись.

## Проверки (этот стенд)

| Проверка | До V4 (V3) | После V4 |
|---|---|---|
| TypeScript API `tsc --noEmit` | PASS | PASS |
| TypeScript Web `tsc -b` | PASS | PASS |
| Build API `npm run build` | PASS | PASS |
| Build Web `npm run build` | PASS | PASS |
| API CI pure | 1059 pass, 2 skip | 1059 pass, 2 skip |
| Web CI pure | 348 pass | 348 pass |
| Resilience (res-01, res-09, release-a, transport) | 59→ V3 55 with schema; V3 4-file ~50 | **59 pass** |
| Квоты 12 / 6 / 2 | PASS | PASS |
| Financial auto-retry | запрещён | запрещён |
| PostgreSQL 17.9 / PostgREST 12.2.12 / Chromium | подтверждено аудитором для V3-01/03/04 | **BLOCKED** на этом хосте |
| Production DB / Render / Vercel | не трогались | не трогались |

## V3, сохранённые без изменений семантики

- V3-01 optional GET организаций/модулей — PASS у независимого аудитора.
- V3-03 запрет auto-retry после 401/403 — PASS.
- V3-04 Retry-After 7200 — PASS.

## V3-02 / V4 — общая lane `rpc` — ИСПРАВЛЕНО

До: Registry, Client Case, Work Engine и DocFlow делили одну lane `rpc`.

Сценарий A: пять Registry 503 открывали `rpc` и блокировали исправный DocFlow.  
Сценарий B: DocFlow 200 между Registry 503 сбрасывал счётчик; failures оставался 1.

После: фиксированные типизированные lanes без Map по tenant/URL/клиентам:

- `registry`
- `client_case`
- `work_engine`
- `docflow`

Классификация — явный allowlist read-aggregate RPC, не prefix.

Остаются на `data_plane` (в том числе финансовые и mutating):

- `accounting_base_recompute_summaries`
- `file_client_operations_period_vat_obligation_filed_audit`
- `client_operations_registry_live_replace`
- `client_operations_registry_live_upsert_one`
- `apply_client_operations_cell_presentations`
- `apply_organization_staff_seat_commercial_terms`
- `consume_security_rate_bucket` (auxiliary: success не сбрасывает чужие lanes)

`security_facts`, `optional` и admission `data_plane` независимы.  
Глобальный `data_plane` OPEN по-прежнему блокирует Isolated domain RPC.  
HALF_OPEN / generation / probe lease независимы: один probe на lane, разные домены одновременно.

Диагностика: `circuitLoadSnapshot().lanes` и `circuit_lanes` в independent diagnostics — только state/failures, без секретов и ПДн.

## Изменённые файлы V4 (поверх V3)

- `apps/api/src/shared/resilience-circuit.pure.ts`
- `apps/api/src/shared/resilience-circuit.service.ts`
- `apps/api/src/shared/request-timing.ts`
- `apps/api/src/shared/independent-diagnostics.pure.ts`
- `apps/api/src/shared/independent-diagnostics.service.ts`
- `apps/api/tests/resilience/res-09-session-recovery.spec.ts`
- `apps/api/tests/resilience/resilience-release-a.pure.spec.ts`
- `docs/resilience/p0-audit-v4-report.md`

## BLOCKED

Реальный PostgreSQL 17.9, PostgREST 12.2.12 и Chromium на этом хосте недоступны. Независимый аудитор должен повторить сценарии A и B на своём стенде.
