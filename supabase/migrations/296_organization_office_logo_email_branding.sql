-- Office logo display flags and WhatsApp number on existing organization_settings.
-- Reuses logo_file_asset_id / organization-assets. Additive only. No new table or bucket.

alter table public.organization_settings
  add column if not exists display_logo_on_documents boolean not null default true,
  add column if not exists display_logo_on_emails boolean not null default true,
  add column if not exists whatsapp_number text;

alter table public.organization_settings
  drop constraint if exists organization_settings_whatsapp_len;

alter table public.organization_settings
  add constraint organization_settings_whatsapp_len
    check (whatsapp_number is null or char_length(whatsapp_number) <= 20);

comment on column public.organization_settings.display_logo_on_documents is
  'When true, the office logo on logo_file_asset_id may appear on newly generated office documents.';
comment on column public.organization_settings.display_logo_on_emails is
  'When true, the office logo may be inlined in newly sent office-branded client emails.';
comment on column public.organization_settings.whatsapp_number is
  'Office WhatsApp E.164 digits (no +). Not the general office phone.';
