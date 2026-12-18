-- 04+05 — grouped Work Engine counts, display-bounded Accounting Base journal
-- with SQL-complete financial totals, atomic derived-summary recompute,
-- cluster-safe job leases (CAS, expire-not-delete, renewal), and DLQ requeue.
-- Does not re-apply 282–286. Posting RPC 286 is unchanged; summaries wrap it.
-- service_role execute only.
-- Journal rows are capped; KPI / summary totals always scan the full tenant set.

create table if not exists public.platform_job_leases (
  job_key text primary key,
  holder text not null,
  expires_at timestamptz not null,
  last_cursor text,
  updated_at timestamptz not null default now()
);

alter table public.platform_job_leases enable row level security;
alter table public.platform_job_leases force row level security;
revoke all on table public.platform_job_leases from public, anon, authenticated;
grant all on table public.platform_job_leases to service_role;

create or replace function public.platform_job_try_lease(
  p_job_key text,
  p_holder text,
  p_ttl_seconds integer default 900
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ttl integer;
  v_now timestamptz := clock_timestamp();
  v_row public.platform_job_leases%rowtype;
begin
  if p_job_key is null or btrim(p_job_key) = '' or p_holder is null or btrim(p_holder) = '' then
    raise exception 'job_key and holder required' using errcode = '22023';
  end if;
  v_ttl := greatest(coalesce(p_ttl_seconds, 900), 30);
  insert into public.platform_job_leases (job_key, holder, expires_at, updated_at)
  values (btrim(p_job_key), btrim(p_holder), v_now + make_interval(secs => v_ttl), v_now)
  on conflict (job_key) do update
    set holder = excluded.holder,
        expires_at = excluded.expires_at,
        updated_at = excluded.updated_at
    where public.platform_job_leases.expires_at < v_now
       or public.platform_job_leases.holder = excluded.holder
  returning * into v_row;
  if v_row.job_key is null then
    return jsonb_build_object('acquired', false);
  end if;
  return jsonb_build_object(
    'acquired', true,
    'holder', v_row.holder,
    'expires_at', v_row.expires_at,
    'last_cursor', v_row.last_cursor
  );
end;
$$;

create or replace function public.platform_job_release_lease(
  p_job_key text,
  p_holder text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer;
begin
  update public.platform_job_leases
     set expires_at = clock_timestamp() - interval '1 second',
         updated_at = clock_timestamp()
   where job_key = btrim(p_job_key)
     and holder = btrim(p_holder);
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('released', v_deleted > 0);
end;
$$;

create or replace function public.platform_job_set_cursor(
  p_job_key text,
  p_holder text,
  p_last_cursor text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.platform_job_leases
     set last_cursor = p_last_cursor,
         updated_at = clock_timestamp()
   where job_key = btrim(p_job_key)
     and holder = btrim(p_holder);
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.platform_job_renew_lease(
  p_job_key text,
  p_holder text,
  p_ttl_seconds integer default 900
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ttl integer;
  v_row public.platform_job_leases%rowtype;
begin
  if p_job_key is null or btrim(p_job_key) = '' or p_holder is null or btrim(p_holder) = '' then
    raise exception 'job_key and holder required' using errcode = '22023';
  end if;
  v_ttl := greatest(coalesce(p_ttl_seconds, 900), 30);
  update public.platform_job_leases
     set expires_at = clock_timestamp() + make_interval(secs => v_ttl),
         updated_at = clock_timestamp()
   where job_key = btrim(p_job_key)
     and holder = btrim(p_holder)
     and expires_at >= clock_timestamp()
  returning * into v_row;
  if v_row.job_key is null then
    return jsonb_build_object('renewed', false);
  end if;
  return jsonb_build_object(
    'renewed', true,
    'holder', v_row.holder,
    'expires_at', v_row.expires_at,
    'last_cursor', v_row.last_cursor
  );
end;
$$;

create or replace function public.work_engine_count_items_by_state(
  p_org_id uuid,
  p_allowed_client_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_by jsonb := '{}'::jsonb;
  v_state text;
  v_n bigint;
  v_total_all bigint := 0;
  v_total_active bigint := 0;
begin
  if p_org_id is null then
    raise exception 'org_id required' using errcode = '22023';
  end if;
  for v_state, v_n in
    select wi.work_state, count(*)::bigint
      from public.work_items wi
     where wi.org_id = p_org_id
       and (
         p_allowed_client_ids is null
         or wi.client_id is null
         or wi.client_id = any (p_allowed_client_ids)
       )
     group by wi.work_state
  loop
    v_by := v_by || jsonb_build_object(v_state, v_n);
    v_total_all := v_total_all + v_n;
    if v_state is distinct from 'done' and v_state is distinct from 'archived' then
      v_total_active := v_total_active + v_n;
    end if;
  end loop;
  return jsonb_build_object(
    'by_state', v_by,
    'total_active', v_total_active,
    'total_all', v_total_all
  );
end;
$$;

create or replace function public.work_engine_scheduler_org_ids()
returns uuid[]
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(array_agg(org_id order by org_id), '{}'::uuid[])
    from (
      select distinct wi.org_id
        from public.work_items wi
       where wi.work_state not in ('done', 'archived')
      union
      select distinct we.org_id
        from public.work_events we
       where we.work_item_id is null
      union
      select distinct p.organization_id
        from public.income_recurring_document_profiles p
       where p.status = 'active'
         and p.document_template_snapshot is not null
    ) s
    where org_id is not null;
$$;

create or replace function public.accounting_base_recompute_summaries(
  p_organization_id uuid,
  p_period_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_rows integer := 0;
  v_periods integer := 0;
begin
  if p_organization_id is null then
    raise exception 'organization_id required' using errcode = '22023';
  end if;

  delete from public.accounting_summaries s
   where s.organization_id = p_organization_id
     and (p_period_id is null or s.period_id = p_period_id);

  with src as (
    select e.period_id,
           e.entry_type,
           e.category_id,
           e.amount,
           e.currency,
           case when e.direction = 'credit' then 'income_total' else 'expense_total' end as side
      from public.accounting_entries e
     where e.organization_id = p_organization_id
       and e.status = 'active'
       and e.posting_state = 'finalized'
       and (p_period_id is null or e.period_id = p_period_id)
  ),
  ins as (
    insert into public.accounting_summaries (
      organization_id, period_id, summary_scope, summary_key, amount_total, currency, calculated_at
    )
    select p_organization_id, period_id, 'period', period_id::text || ':' || side, sum(amount), currency, v_now
      from src
     group by period_id, side, currency
    union all
    select p_organization_id, period_id, 'global', 'entry_type:' || entry_type || ':' || side, sum(amount), currency, v_now
      from src
     group by period_id, entry_type, side, currency
    union all
    select p_organization_id, period_id, 'category', category_id::text || ':' || side, sum(amount), currency, v_now
      from src
     group by period_id, category_id, side, currency
    returning 1
  )
  select count(*)::int into v_rows from ins;

  select count(distinct period_id)::int
    into v_periods
    from public.accounting_summaries
   where organization_id = p_organization_id
     and (p_period_id is null or period_id = p_period_id);

  return jsonb_build_object(
    'periods', coalesce(v_periods, 0),
    'rows_written', coalesce(v_rows, 0)
  );
end;
$$;

drop function if exists public.accounting_base_refreshed_aggregate(uuid);
drop function if exists public.accounting_base_refreshed_aggregate(uuid, integer, uuid);
drop function if exists public.accounting_base_refreshed_aggregate(uuid, integer, uuid, integer);

create or replace function public.accounting_base_refreshed_aggregate(
  p_organization_id uuid,
  p_entry_limit integer default 200,
  p_focus_entry_id uuid default null,
  p_entry_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_limit integer;
  v_offset integer;
  v_total integer;
  v_draft integer;
  v_finalized integer;
  v_archived integer;
  v_payload jsonb;
begin
  if p_organization_id is null then
    raise exception 'organization_id required' using errcode = '22023';
  end if;
  v_limit := greatest(coalesce(p_entry_limit, 200), 0);
  v_offset := greatest(coalesce(p_entry_offset, 0), 0);

  select count(*)::int,
         count(*) filter (where posting_state = 'draft')::int,
         count(*) filter (where posting_state = 'finalized')::int,
         count(*) filter (where status = 'archived')::int
    into v_total, v_draft, v_finalized, v_archived
    from public.accounting_entries e
   where e.organization_id = p_organization_id;

  select jsonb_build_object(
    'organization_id', p_organization_id,
    'periods', coalesce((
      select jsonb_agg(to_jsonb(p) order by p.period_start desc)
        from public.accounting_periods p
       where p.organization_id = p_organization_id
    ), '[]'::jsonb),
    'categories', coalesce((
      select jsonb_agg(to_jsonb(c) order by c.is_system desc, c.name)
        from public.accounting_categories c
       where c.is_system = true or c.organization_id = p_organization_id
    ), '[]'::jsonb),
    'entries', coalesce((
      select jsonb_agg(to_jsonb(s) order by s.entry_date desc, s.created_at desc)
        from (
          (
            select e.*
              from public.accounting_entries e
             where e.organization_id = p_organization_id
             order by e.entry_date desc, e.created_at desc
             offset v_offset
             limit v_limit
          )
          union
          (
            select e.*
              from public.accounting_entries e
             where p_focus_entry_id is not null
               and e.organization_id = p_organization_id
               and e.id = p_focus_entry_id
          )
        ) s
    ), '[]'::jsonb),
    'entry_links', coalesce((
      select jsonb_agg(to_jsonb(l) order by l.created_at desc)
        from public.accounting_entry_links l
       where l.organization_id = p_organization_id
         and l.accounting_entry_id in (
           select s.id from (
             (
               select e.id
                 from public.accounting_entries e
                where e.organization_id = p_organization_id
                order by e.entry_date desc, e.created_at desc
                offset v_offset
                limit v_limit
             )
             union
             (
               select e.id
                 from public.accounting_entries e
                where p_focus_entry_id is not null
                  and e.organization_id = p_organization_id
                  and e.id = p_focus_entry_id
             )
           ) s
         )
    ), '[]'::jsonb),
    'summaries', coalesce((
      select jsonb_agg(to_jsonb(s) order by s.calculated_at desc)
        from public.accounting_summaries s
       where s.organization_id = p_organization_id
    ), '[]'::jsonb),
    'financial_totals', public.accounting_base_summary_totals(p_organization_id),
    'entry_counts', jsonb_build_object(
      'total', coalesce(v_total, 0),
      'draft', coalesce(v_draft, 0),
      'finalized', coalesce(v_finalized, 0),
      'archived', coalesce(v_archived, 0)
    ),
    'period_entry_counts', coalesce((
      select jsonb_agg(jsonb_build_object('period_id', period_id, 'count', n))
        from (
          select e.period_id, count(*)::int as n
            from public.accounting_entries e
           where e.organization_id = p_organization_id
           group by e.period_id
        ) x
    ), '[]'::jsonb),
    'category_usage_counts', coalesce((
      select jsonb_agg(jsonb_build_object('category_id', category_id, 'count', n))
        from (
          select e.category_id, count(*)::int as n
            from public.accounting_entries e
           where e.organization_id = p_organization_id
           group by e.category_id
        ) x
    ), '[]'::jsonb),
    'entries_limit', v_limit,
    'entries_offset', v_offset,
    'entries_has_more', coalesce(v_total, 0) > (v_offset + v_limit)
  ) into v_payload;
  return v_payload;
end;
$$;

create or replace function public.accounting_base_summary_totals(
  p_organization_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  if p_organization_id is null then
    raise exception 'organization_id required' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'totals_by_direction', coalesce((
      select jsonb_agg(jsonb_build_object(
               'direction', direction,
               'amount_total', amount_total,
               'currency', currency
             ) order by direction, currency)
        from (
          select e.direction, e.currency, sum(e.amount) as amount_total
            from public.accounting_entries e
           where e.organization_id = p_organization_id
             and e.status = 'active'
             and e.posting_state = 'finalized'
           group by e.direction, e.currency
        ) d
    ), '[]'::jsonb),
    'totals_by_period', coalesce((
      select jsonb_agg(jsonb_build_object(
               'period_id', period_id,
               'amount_total', amount_total,
               'currency', currency
             ) order by period_id, currency)
        from (
          select e.period_id, e.currency, sum(e.amount) as amount_total
            from public.accounting_entries e
           where e.organization_id = p_organization_id
             and e.status = 'active'
             and e.posting_state = 'finalized'
           group by e.period_id, e.currency
        ) p
    ), '[]'::jsonb),
    'totals_by_category', coalesce((
      select jsonb_agg(jsonb_build_object(
               'category_id', category_id,
               'amount_total', amount_total,
               'currency', currency
             ) order by category_id, currency)
        from (
          select e.category_id, e.currency, sum(e.amount) as amount_total
            from public.accounting_entries e
           where e.organization_id = p_organization_id
             and e.status = 'active'
             and e.posting_state = 'finalized'
           group by e.category_id, e.currency
        ) c
    ), '[]'::jsonb),
    'entry_count', (
      select count(*)::int from public.accounting_entries e
       where e.organization_id = p_organization_id
         and e.status = 'active'
         and e.posting_state = 'finalized'
    ),
    'last_calculated_at', (
      select max(s.calculated_at) from public.accounting_summaries s
       where s.organization_id = p_organization_id
    ),
    'summary_rows', (
      select count(*)::int from public.accounting_summaries s
       where s.organization_id = p_organization_id
    )
  );
end;
$$;

create or replace function public.accounting_base_post_income_document_with_summaries(
  p_organization_id uuid,
  p_income_document_id uuid,
  p_created_by uuid,
  p_entry_type text,
  p_direction text,
  p_description text,
  p_amount numeric,
  p_currency char(3),
  p_source_type text,
  p_client_id uuid,
  p_issue_date date,
  p_period_label text,
  p_period_start date,
  p_period_end date,
  p_signature text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
  v_period uuid;
begin
  v_result := public.accounting_base_post_income_document(
    p_organization_id,
    p_income_document_id,
    p_created_by,
    p_entry_type,
    p_direction,
    p_description,
    p_amount,
    p_currency,
    p_source_type,
    p_client_id,
    p_issue_date,
    p_period_label,
    p_period_start,
    p_period_end,
    p_signature
  );
  v_period := nullif(v_result->>'accounting_period_id', '')::uuid;
  perform public.accounting_base_recompute_summaries(p_organization_id, v_period);
  return v_result;
end;
$$;

create or replace function public.document_upload_session_requeue_dead(
  p_id uuid,
  p_organization_id uuid,
  p_max_attempts integer default 5
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_attempts integer;
  v_max integer;
begin
  if p_id is null or p_organization_id is null then
    raise exception 'id and organization_id required' using errcode = '22023';
  end if;
  if to_regclass('public.document_upload_sessions') is null then
    return jsonb_build_object('ok', false, 'requeued', false, 'code', 'TABLE_MISSING');
  end if;
  v_max := greatest(coalesce(p_max_attempts, 5), 1);

  select s.status, s.processing_attempts
    into v_status, v_attempts
    from public.document_upload_sessions s
   where s.id = p_id
     and s.organization_id = p_organization_id
     for update;
  if v_status is null then
    return jsonb_build_object('ok', false, 'requeued', false, 'code', 'NOT_FOUND');
  end if;
  if v_status in ('completed', 'rejected') then
    return jsonb_build_object(
      'ok', false,
      'requeued', false,
      'code', 'TERMINAL_SUCCESS',
      'previous_status', v_status,
      'previous_attempts', v_attempts
    );
  end if;
  if coalesce(v_attempts, 0) < v_max and v_status is distinct from 'failed' then
    return jsonb_build_object(
      'ok', false,
      'requeued', false,
      'code', 'NOT_DEAD',
      'previous_status', v_status,
      'previous_attempts', v_attempts
    );
  end if;

  update public.document_upload_sessions
     set processing_attempts = 0,
         status = 'uploaded',
         processing_lease_token = null,
         processing_locked_at = null
   where id = p_id
     and organization_id = p_organization_id;

  return jsonb_build_object(
    'ok', true,
    'requeued', true,
    'previous_status', v_status,
    'previous_attempts', v_attempts
  );
end;
$$;

revoke all on function public.platform_job_try_lease(text, text, integer) from public, anon, authenticated;
grant execute on function public.platform_job_try_lease(text, text, integer) to service_role;
revoke all on function public.platform_job_release_lease(text, text) from public, anon, authenticated;
grant execute on function public.platform_job_release_lease(text, text) to service_role;
revoke all on function public.platform_job_set_cursor(text, text, text) from public, anon, authenticated;
grant execute on function public.platform_job_set_cursor(text, text, text) to service_role;
revoke all on function public.platform_job_renew_lease(text, text, integer) from public, anon, authenticated;
grant execute on function public.platform_job_renew_lease(text, text, integer) to service_role;
revoke all on function public.work_engine_count_items_by_state(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.work_engine_count_items_by_state(uuid, uuid[]) to service_role;
revoke all on function public.work_engine_scheduler_org_ids() from public, anon, authenticated;
grant execute on function public.work_engine_scheduler_org_ids() to service_role;
revoke all on function public.accounting_base_recompute_summaries(uuid, uuid) from public, anon, authenticated;
grant execute on function public.accounting_base_recompute_summaries(uuid, uuid) to service_role;
revoke all on function public.accounting_base_refreshed_aggregate(uuid, integer, uuid, integer) from public, anon, authenticated;
grant execute on function public.accounting_base_refreshed_aggregate(uuid, integer, uuid, integer) to service_role;
revoke all on function public.accounting_base_summary_totals(uuid) from public, anon, authenticated;
grant execute on function public.accounting_base_summary_totals(uuid) to service_role;
revoke all on function public.document_upload_session_requeue_dead(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.document_upload_session_requeue_dead(uuid, uuid, integer) to service_role;
revoke all on function public.accounting_base_post_income_document_with_summaries(
  uuid, uuid, uuid, text, text, text, numeric, char, text, uuid, date, text, date, date, text
) from public, anon, authenticated;
grant execute on function public.accounting_base_post_income_document_with_summaries(
  uuid, uuid, uuid, text, text, text, numeric, char, text, uuid, date, text, date, date, text
) to service_role;
