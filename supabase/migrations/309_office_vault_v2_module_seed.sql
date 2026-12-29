-- VAULT-V2-02: register office-vault in the existing modules catalog.
-- Global OFF, sellable, initial price 0 ILS. Does not change other modules.
-- Numbers 304–306 remain permanently forbidden. 307 is Client Operations VAT handling.

insert into public.modules (
  id, code, name, description, scope_type, is_active, is_sellable, default_visibility,
  version, category, schema_version, migration_version, nav_label, nav_path, nav_order, is_system
)
select
  'f1000000-0000-4000-8000-0000000000a1'::uuid,
  'office-vault',
  'Office Vault',
  'Office archive library. Copies documents through the NodexPro Export API.',
  'global',
  false,
  true,
  'hidden',
  '2.0.0',
  'archive',
  1,
  309,
  'Office Vault',
  null,
  900,
  false
where not exists (
  select 1 from public.modules m where m.code = 'office-vault'
);

insert into public.module_plans (module_id, code, name, billing_period, currency, price_amount, sort_order, is_active)
select m.id, 'free', 'Free', 'month', 'ILS', 0, 0, true
from public.modules m
where m.code = 'office-vault'
  and not exists (
    select 1 from public.module_plans mp where mp.module_id = m.id and mp.code = 'free'
  );

insert into public.module_plans (module_id, code, name, billing_period, currency, price_amount, sort_order, is_active)
select m.id, 'pro', 'Pro', 'month', 'ILS', 0, 1, true
from public.modules m
where m.code = 'office-vault'
  and not exists (
    select 1 from public.module_plans mp where mp.module_id = m.id and mp.code = 'pro'
  );

insert into public.module_plan_limits (module_plan_id, limit_code, limit_value, is_unlimited)
select mp.id, v.limit_code, v.limit_value, false
from public.module_plans mp
join public.modules m on m.id = mp.module_id
join (
  values
    ('free', 'vault_free_monthly_gb', 0::numeric),
    ('free', 'vault_initial_archive_gb', 0::numeric),
    ('free', 'vault_feature_auto_archive', 1::numeric),
    ('free', 'vault_feature_manual_refresh', 1::numeric),
    ('free', 'vault_feature_local_library', 1::numeric),
    ('free', 'vault_feature_preview', 1::numeric),
    ('free', 'vault_feature_name_search', 1::numeric),
    ('free', 'vault_feature_save', 1::numeric),
    ('free', 'vault_feature_print', 1::numeric),
    ('free', 'vault_feature_offline', 1::numeric),
    ('free', 'vault_feature_full_text', 0::numeric),
    ('free', 'vault_feature_ocr', 0::numeric),
    ('free', 'vault_feature_manual_add', 0::numeric),
    ('free', 'vault_feature_drag_drop', 0::numeric),
    ('free', 'vault_feature_custom_folders', 0::numeric),
    ('free', 'vault_feature_import_archive', 0::numeric),
    ('free', 'vault_feature_standalone', 0::numeric),
    ('pro', 'vault_free_monthly_gb', 0::numeric),
    ('pro', 'vault_paid_monthly_gb', 0::numeric),
    ('pro', 'vault_initial_archive_gb', 0::numeric),
    ('pro', 'vault_feature_auto_archive', 1::numeric),
    ('pro', 'vault_feature_manual_refresh', 1::numeric),
    ('pro', 'vault_feature_local_library', 1::numeric),
    ('pro', 'vault_feature_preview', 1::numeric),
    ('pro', 'vault_feature_name_search', 1::numeric),
    ('pro', 'vault_feature_save', 1::numeric),
    ('pro', 'vault_feature_print', 1::numeric),
    ('pro', 'vault_feature_offline', 1::numeric),
    ('pro', 'vault_feature_full_text', 1::numeric),
    ('pro', 'vault_feature_ocr', 1::numeric),
    ('pro', 'vault_feature_manual_add', 1::numeric),
    ('pro', 'vault_feature_drag_drop', 1::numeric),
    ('pro', 'vault_feature_custom_folders', 1::numeric),
    ('pro', 'vault_feature_import_archive', 1::numeric),
    ('pro', 'vault_feature_standalone', 1::numeric)
) as v(plan_code, limit_code, limit_value)
  on mp.code = v.plan_code
where m.code = 'office-vault'
  and not exists (
    select 1
    from public.module_plan_limits mpl
    where mpl.module_plan_id = mp.id
      and mpl.limit_code = v.limit_code
  );
