-- P0 session denylist. Access JWTs stay valid in GoTrue until expiry; Core rejects
-- tokens issued at or before revoked_before. service_role only. Do not apply to
-- production without explicit approval. Idempotent.

create table if not exists public.user_access_token_revocations (
  user_id uuid primary key references public.users(id) on delete cascade,
  revoked_before timestamptz not null,
  reason text not null default 'logout',
  updated_at timestamptz not null default now(),
  constraint user_access_token_revocations_reason_len check (char_length(reason) between 1 and 80)
);

alter table public.user_access_token_revocations enable row level security;
alter table public.user_access_token_revocations force row level security;
revoke all on table public.user_access_token_revocations from public, anon, authenticated;
grant select, insert, update, delete on table public.user_access_token_revocations to service_role;

comment on table public.user_access_token_revocations is
  'Core access-token revoke watermark. JWT iat <= revoked_before is unauthorized even if GoTrue still accepts the token.';
