-- Canonical office email on the existing organization_settings profile.
-- Not users.email, not clients.email, not a second office profile.
-- Used on document identity / PDF signature. Additive only.

alter table public.organization_settings
  add column if not exists email text,
  add column if not exists display_email_on_documents boolean not null default true;

alter table public.organization_settings
  drop constraint if exists organization_settings_email_len;

alter table public.organization_settings
  add constraint organization_settings_email_len
    check (email is null or char_length(email) <= 254);

comment on column public.organization_settings.email is
  'Office public contact email. Not a user login email and not a client email.';
comment on column public.organization_settings.display_email_on_documents is
  'When true, office email may appear on generated office documents (same pattern as phone).';
