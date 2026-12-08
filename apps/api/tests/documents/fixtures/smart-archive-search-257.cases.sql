-- Content-search cases after migration 257. Filename is unrelated to the PDF body.

insert into public.file_assets (id, organization_id, mime_type, scan_status, file_name) values
  ('00000000-0000-4000-8000-0000000000f6', '00000000-0000-4000-8000-00000000000a', 'application/pdf', 'clean', 'scan-file-8831.pdf');

insert into public.documents (
  id, organization_id, primary_client_id, is_archived, title, document_type_code, document_date
) values
  ('00000000-0000-4000-8000-0000000000d5', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', false, 'scan-file-8831.pdf', 'receipt', '2024-06-01');

insert into public.document_versions (
  id, document_id, organization_id, is_current, file_asset_id, original_file_name, version_number
) values
  ('00000000-0000-4000-8000-0000000000e5', '00000000-0000-4000-8000-0000000000d5', '00000000-0000-4000-8000-00000000000a', true, '00000000-0000-4000-8000-0000000000f6', 'scan-file-8831.pdf', 1);

create or replace function pg_temp.search(
  p_org uuid,
  p_allowed uuid[] default null,
  p_include_clientless boolean default true,
  p_tokens text[] default array[]::text[],
  p_digits text[] default array[]::text[],
  p_periods text[] default array[]::text[],
  p_client uuid default null,
  p_year integer default null,
  p_period text default null,
  p_type text default null,
  p_limit integer default 20,
  p_offset integer default 0
) returns jsonb
language sql
as $$
  select public.smart_archive_search(
    p_org, p_allowed, p_include_clientless, p_tokens, p_digits, p_periods, array[]::integer[],
    p_client, p_year, p_period, p_type, null, false, p_limit, p_offset
  );
$$;

insert into public.document_smart_archive_projection (
  organization_id, source_kind, record_id, version_id, content_text, content_status
) values
  (
    '00000000-0000-4000-8000-00000000000a',
    'hub',
    '00000000-0000-4000-8000-0000000000d5',
    '00000000-0000-4000-8000-0000000000e5',
    E'OpenAI Receipt\nManual purchase\nInvoice number 5TRYFDZS-0001\nPaid with Open AI credits',
    'extracted'
  );

do $$
declare
  r jsonb;
  n int;
  ids uuid[];
begin
  -- Body-only match: filename has no company name.
  r := pg_temp.search('00000000-0000-4000-8000-00000000000a', null, true, array['openai']);
  if (r->>'total')::int < 1 then
    raise exception 'openai body search missed: %', r;
  end if;
  if not exists (
    select 1 from jsonb_array_elements(r->'items') item
    where item->>'record_id' = '00000000-0000-4000-8000-0000000000d5'
  ) then
    raise exception 'openai body search did not return d5: %', r;
  end if;

  r := pg_temp.search('00000000-0000-4000-8000-00000000000a', null, true, array['open', 'ai', 'openai']);
  if not exists (
    select 1 from jsonb_array_elements(r->'items') item
    where item->>'record_id' = '00000000-0000-4000-8000-0000000000d5'
  ) then
    raise exception 'Open AI compact search missed d5: %', r;
  end if;

  r := pg_temp.search('00000000-0000-4000-8000-00000000000a', null, true, array['receipt']);
  if not exists (
    select 1 from jsonb_array_elements(r->'items') item
    where item->>'record_id' = '00000000-0000-4000-8000-0000000000d5'
  ) then
    raise exception 'Receipt body search missed d5: %', r;
  end if;

  r := pg_temp.search('00000000-0000-4000-8000-00000000000a', null, true, array['5tryfdzs', '0001', '5tryfdzs0001']);
  if not exists (
    select 1 from jsonb_array_elements(r->'items') item
    where item->>'record_id' = '00000000-0000-4000-8000-0000000000d5'
  ) then
    raise exception 'invoice number body search missed d5: %', r;
  end if;

  r := pg_temp.search('00000000-0000-4000-8000-00000000000a', null, true, array['manual', 'purchase', 'manualpurchase']);
  if not exists (
    select 1 from jsonb_array_elements(r->'items') item
    where item->>'record_id' = '00000000-0000-4000-8000-0000000000d5'
  ) then
    raise exception 'Manual purchase body search missed d5: %', r;
  end if;

  -- Combined with existing type filter
  r := pg_temp.search(
    '00000000-0000-4000-8000-00000000000a', null, true, array['openai'], array[]::text[], array[]::text[],
    null, null, null, 'receipt'
  );
  n := (r->>'total')::int;
  if n <> 1 then
    raise exception 'openai + receipt type expected 1 got % %', n, r;
  end if;

  -- Tenant isolation still holds for the new row
  r := pg_temp.search('00000000-0000-4000-8000-00000000000b', null, true, array['openai']);
  select coalesce(array_agg((item->>'record_id')::uuid), array[]::uuid[]) into ids
  from jsonb_array_elements(r->'items') item;
  if '00000000-0000-4000-8000-0000000000d5' = any (ids) then
    raise exception 'org A body document leaked into org B';
  end if;

  -- Restricted allow-list still cannot see other-office content
  r := pg_temp.search(
    '00000000-0000-4000-8000-00000000000a',
    array['00000000-0000-4000-8000-0000000000c2'::uuid],
    false,
    array['openai']
  );
  select coalesce(array_agg((item->>'record_id')::uuid), array[]::uuid[]) into ids
  from jsonb_array_elements(r->'items') item;
  if '00000000-0000-4000-8000-0000000000d5' = any (ids) then
    raise exception 'c1 receipt leaked into c2 allow-list';
  end if;
end $$;
