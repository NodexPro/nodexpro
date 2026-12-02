-- Query-only covering indexes for Client Operations registry / obligations / snapshots.
-- No business-rule change. Idempotent.

create index if not exists idx_client_obligations_org_period_type_active
  on public.client_obligations (organization_id, period_key, obligation_type, is_active);

create index if not exists idx_client_obligations_org_client_active_due
  on public.client_obligations (organization_id, client_id, is_active, due_date);

create index if not exists idx_co_period_appl_snap_org_period_client
  on public.client_operations_period_applicability_snapshots (
    organization_id,
    operational_period_key,
    client_id
  );

create index if not exists idx_co_custom_col_period_vals_org_period_client
  on public.client_operations_registry_custom_column_period_values (
    organization_id,
    operational_period_key,
    client_id
  );

create index if not exists idx_client_payroll_period_state_org_period
  on public.client_payroll_period_state (organization_id, payroll_period_key);

create index if not exists idx_co_se_ni_month_settings_org_period
  on public.client_operations_self_employed_ni_month_settings (organization_id, period_key);
