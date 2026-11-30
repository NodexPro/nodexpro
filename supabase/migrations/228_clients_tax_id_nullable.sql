-- Allow imported clients without a tax ID. Unique(organization_id, tax_id) stays.
-- PostgreSQL UNIQUE treats NULLs as distinct, so several clients in one org may
-- have NULL tax_id. Empty string is not used; application persists NULL.
-- Idempotent. Does not drop or rewrite the unique constraint or idx_clients_tax_id.

do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'clients'
      and column_name = 'tax_id'
      and is_nullable = 'NO'
  ) then
    alter table public.clients
      alter column tax_id drop not null;
  end if;
end $$;

comment on column public.clients.tax_id is
  'HP / tax ID; unique per organization when present; NULL when imported without an identifier';
