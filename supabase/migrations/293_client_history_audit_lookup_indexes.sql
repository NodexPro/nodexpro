-- PERF: history tab audit lookup. Split entity_id vs payload client_id so each
-- path can use an index. Does not change audit writes, RLS, tenant isolation,
-- or retained events. Additive indexes only.

create index if not exists idx_audit_log_org_module_entity_created
  on public.audit_log (organization_id, module_code, entity_id, created_at desc);

create index if not exists idx_audit_log_org_module_payload_client_created
  on public.audit_log (organization_id, module_code, ((payload_json->>'client_id')), created_at desc)
  where payload_json ? 'client_id';
