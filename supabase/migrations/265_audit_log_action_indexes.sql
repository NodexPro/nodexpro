-- PERF-01: indexes for proven slow audit_log lookups.
-- Does not change audit writes, RLS, tenant isolation, or retained events.
-- Existing indexes kept:
--   idx_audit_log_org_created (organization_id, created_at desc)
--   idx_audit_log_actor (actor_user_id, created_at desc)
--   idx_audit_log_org_module_created (organization_id, module_code, created_at desc)
-- These two are not duplicates: they lead with action / (actor, action).

create index if not exists idx_audit_log_action_created
  on public.audit_log (action, created_at desc);

create index if not exists idx_audit_log_actor_action_created
  on public.audit_log (actor_user_id, action, created_at desc);
