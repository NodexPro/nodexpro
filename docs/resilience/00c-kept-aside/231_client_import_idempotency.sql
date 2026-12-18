-- Replay protection for clients Excel/CSV import_clients. Same org + same payload
-- hash returns the stored result instead of creating duplicate NULL-tax-id rows.
-- service_role only. Do not apply to production without explicit approval.

create table if not exists public.client_import_idempotency (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  request_hash text not null,
  result_json jsonb not null,
  created_at timestamptz not null default now(),
  primary key (organization_id, request_hash),
  constraint client_import_idempotency_hash_len check (char_length(request_hash) = 64)
);

alter table public.client_import_idempotency enable row level security;
alter table public.client_import_idempotency force row level security;
revoke all on table public.client_import_idempotency from public, anon, authenticated;
grant select, insert, update, delete on table public.client_import_idempotency to service_role;
