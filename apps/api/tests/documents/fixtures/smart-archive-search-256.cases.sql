-- Cases for public.smart_archive_search after 256. Raises on failure.

delete from public.client_documents;
delete from public.client_document_folders;
delete from public.document_versions;
delete from public.documents;
delete from public.file_assets;
delete from public.clients;
delete from public.organizations;
delete from public.document_smart_archive_projection;

insert into public.organizations (id) values
  ('00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-00000000000b');

insert into public.clients (id, organization_id, display_name, legal_name, tax_id) values
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-00000000000a', 'ישראל כהן', 'ישראל כהן בע״מ', '012345678'),
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-00000000000a', 'עסק שני', 'עסק שני בעמ', '514123456'),
  ('00000000-0000-4000-8000-0000000000c3', '00000000-0000-4000-8000-00000000000b', 'ישראל כהן', 'other office', '012345678');

insert into public.file_assets (id, organization_id, mime_type, scan_status, file_name) values
  ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-00000000000a', 'application/pdf', 'clean', '106.pdf'),
  ('00000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-00000000000a', 'application/pdf', 'not_configured', 'vat.pdf'),
  ('00000000-0000-4000-8000-0000000000f3', '00000000-0000-4000-8000-00000000000a', 'application/pdf', 'blocked', 'secret.pdf'),
  ('00000000-0000-4000-8000-0000000000f4', '00000000-0000-4000-8000-00000000000b', 'application/pdf', 'clean', '106-b.pdf'),
  ('00000000-0000-4000-8000-0000000000f5', '00000000-0000-4000-8000-00000000000a', 'application/pdf', 'clean', 'ws.pdf');

insert into public.documents (
  id, organization_id, primary_client_id, is_archived, title, document_type_code, document_date
) values
  ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', false, 'טופס 106 לשנת 2024', 'form_106', '2024-11-01'),
  ('00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c2', false, 'מע״מ 11.2024', 'vat_report', '2024-11-15'),
  ('00000000-0000-4000-8000-0000000000d3', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', false, 'blocked secret', 'secret', '2024-11-01'),
  ('00000000-0000-4000-8000-0000000000d4', '00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000c3', false, 'טופס 106 לשנת 2024', 'form_106', '2024-11-01');

insert into public.document_versions (
  id, document_id, organization_id, is_current, file_asset_id, original_file_name, version_number
) values
  ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-00000000000a', true, '00000000-0000-4000-8000-0000000000f1', '106.pdf', 1),
  ('00000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-0000000000d2', '00000000-0000-4000-8000-00000000000a', true, '00000000-0000-4000-8000-0000000000f2', 'vat.pdf', 1),
  ('00000000-0000-4000-8000-0000000000e3', '00000000-0000-4000-8000-0000000000d3', '00000000-0000-4000-8000-00000000000a', true, '00000000-0000-4000-8000-0000000000f3', 'secret.pdf', 1),
  ('00000000-0000-4000-8000-0000000000e4', '00000000-0000-4000-8000-0000000000d4', '00000000-0000-4000-8000-00000000000b', true, '00000000-0000-4000-8000-0000000000f4', '106-b.pdf', 1);

insert into public.client_document_folders (id, organization_id, name_he, system_key) values
  ('00000000-0000-4000-8000-0000000000fd', '00000000-0000-4000-8000-00000000000a', 'שוטף', 'current');

insert into public.client_documents (
  id, organization_id, client_id, file_asset_id, folder_id, filing_kind, reporting_period_key, display_label_he
) values
  ('00000000-0000-4000-8000-0000000000ea', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000f5', '00000000-0000-4000-8000-0000000000fd', 'workspace', '2024-11', 'אישור ניהול ספרים');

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

do $$
declare
  r jsonb;
  n int;
  ids uuid[];
begin
  -- CTE scope: empty query must return JSON, not 42P01.
  r := pg_temp.search('00000000-0000-4000-8000-00000000000a');
  if r is null or jsonb_typeof(r->'items') <> 'array' then
    raise exception 'empty office search did not return items array';
  end if;
  n := (r->>'total')::int;
  -- hub d1+d2 + workspace w1; blocked d3 excluded
  if n <> 3 then
    raise exception 'office empty total expected 3 got % payload %', n, r;
  end if;

  -- Client name
  r := pg_temp.search('00000000-0000-4000-8000-00000000000a', null, true, array['כהן']);
  if (r->>'total')::int < 1 then
    raise exception 'client name search missed כהן: %', r;
  end if;

  -- Tax id / company number digits
  r := pg_temp.search('00000000-0000-4000-8000-00000000000a', null, true, array[]::text[], array['012345678']);
  if (r->>'total')::int < 1 then
    raise exception 'tax id search missed 012345678: %', r;
  end if;
  r := pg_temp.search('00000000-0000-4000-8000-00000000000a', null, true, array[]::text[], array['514123456']);
  if (r->>'total')::int < 1 then
    raise exception 'company number search missed 514123456: %', r;
  end if;

  -- Document title
  r := pg_temp.search('00000000-0000-4000-8000-00000000000a', null, true, array['טופס']);
  if (r->>'total')::int < 1 then
    raise exception 'title search missed טופס: %', r;
  end if;

  -- Period filter
  r := pg_temp.search(
    '00000000-0000-4000-8000-00000000000a', null, true, array[]::text[], array[]::text[], array[]::text[],
    null, null, '2024-11', null
  );
  if (r->>'total')::int < 1 then
    raise exception 'period filter 2024-11 missed: %', r;
  end if;

  -- Document type filter
  r := pg_temp.search(
    '00000000-0000-4000-8000-00000000000a', null, true, array[]::text[], array[]::text[], array[]::text[],
    null, null, null, 'form_106'
  );
  if (r->>'total')::int <> 1 then
    raise exception 'document type form_106 expected 1 got % %', r->>'total', r;
  end if;

  -- Tenant isolation: org B must not appear in org A results
  r := pg_temp.search('00000000-0000-4000-8000-00000000000a');
  select coalesce(array_agg((item->>'record_id')::uuid), array[]::uuid[])
    into ids
  from jsonb_array_elements(r->'items') item;
  if '00000000-0000-4000-8000-0000000000d4' = any (ids) then
    raise exception 'org B document leaked into org A';
  end if;

  r := pg_temp.search('00000000-0000-4000-8000-00000000000b');
  if (r->>'total')::int <> 1 then
    raise exception 'org B empty search expected 1 got %', r->>'total';
  end if;
  if (r->'items'->0->>'record_id') <> '00000000-0000-4000-8000-0000000000d4' then
    raise exception 'org B returned unexpected record %', r;
  end if;

  -- Restricted allow-list: only client c1
  r := pg_temp.search(
    '00000000-0000-4000-8000-00000000000a',
    array['00000000-0000-4000-8000-0000000000c1'::uuid],
    false
  );
  if (r->>'total')::int <> 2 then
    raise exception 'allow-list c1 expected 2 (hub+workspace) got % %', r->>'total', r;
  end if;
  select coalesce(array_agg((item->>'record_id')::uuid), array[]::uuid[])
    into ids
  from jsonb_array_elements(r->'items') item;
  if '00000000-0000-4000-8000-0000000000d2' = any (ids) then
    raise exception 'client c2 leaked into c1 allow-list';
  end if;

  -- Empty allow-list hides client-bound workspace/hub
  r := pg_temp.search('00000000-0000-4000-8000-00000000000a', array[]::uuid[], false);
  if (r->>'total')::int <> 0 then
    raise exception 'empty allow-list expected 0 got % %', r->>'total', r;
  end if;

  -- Pagination
  r := pg_temp.search(
    '00000000-0000-4000-8000-00000000000a', null, true, array[]::text[], array[]::text[], array[]::text[],
    null, null, null, null, 1, 0
  );
  if jsonb_array_length(r->'items') <> 1 or (r->>'total')::int <> 3 then
    raise exception 'pagination expected total 3 page size 1 got %', r;
  end if;

  -- Blocked scan_status is excluded
  r := pg_temp.search('00000000-0000-4000-8000-00000000000a', null, true, array['secret']);
  select coalesce(array_agg((item->>'record_id')::uuid), array[]::uuid[])
    into ids
  from jsonb_array_elements(r->'items') item;
  if '00000000-0000-4000-8000-0000000000d3' = any (ids) then
    raise exception 'blocked file appeared in search';
  end if;
end $$;
