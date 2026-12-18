# Accounting Settings — next architecture stage (not Phase I)

Baseline: **do not change** `architecture-baseline.json`. These 6 NEW Architecture Enforcer errors stay visible until a dedicated stage migrates Accounting Settings to Core → Commands → Aggregate → UI (fees pattern).

Do not treat this file as a product design change. Do not fold the errors into the Phase I SHA as “fixed”.

## Remaining NEW errors (`ClientAccountingSettingsTab.tsx`)

| # | Surface | Typical Enforcer rule | Why it is not Phase I |
| --- | --- | --- | --- |
| A1 | GET `accounting-settings/.../block-modal` | RULE_B extra read | Modal truth is a second GET beside the tab aggregate |
| A2 | GET `accounting-settings/.../vehicle-fleet/item-modal` | RULE_B extra read | Same: item modal not in the case |
| A3 | POST `.../modal-visibility` (expense block) | RULE_C non-command write | Visibility write is not a named command |
| A4 | POST `.../modal-visibility` (second block) | RULE_C non-command write | Same |
| A5 | POST `.../vehicle-fleet/item-modal-visibility` | RULE_C non-command write | Same |
| A6 | POST `.../normalize-draft` (income) | RULE_C hidden write | R6 from the 33-error classification |

## Stage contract (when scheduled)

- One screen = one aggregate. Modal payloads travel on the case or a command result, not a side GET.
- One user action = one command. No PATCH/save-all, no modal-visibility POST as truth.
- After the command: full refreshed case; UI renders only that truth.
- Tenant isolation, RBAC, atomic writes, no N+1, no extra GET after write.
- No VAT / NI / fee / reporting-calendar change. No baseline weaken.
