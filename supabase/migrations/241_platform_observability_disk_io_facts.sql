-- Platform observability: read-only Disk IO / Postgres statistics for Platform Owner.
-- Technical facts only. No query text, no SQL parameters, no tenant payloads.
-- service_role only. Do not grant to anon/authenticated/public.
-- Not invoked on office user requests. Owner panel / independent sampler only.

create or replace function public.platform_observability_disk_io_facts()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  result jsonb;
  statements_on boolean := false;
  statements jsonb := '[]'::jsonb;
begin
  statements_on := exists (select 1 from pg_extension where extname = 'pg_stat_statements');

  if statements_on then
    begin
      execute $q$
        select coalesce(jsonb_agg(x), '[]'::jsonb)
        from (
          select
            s.queryid::text as queryid,
            s.calls,
            round(s.total_exec_time::numeric, 2) as total_ms,
            round(s.mean_exec_time::numeric, 2) as mean_ms,
            s.rows,
            s.shared_blks_hit,
            s.shared_blks_read,
            s.temp_blks_written,
            s.temp_blks_read
          from pg_stat_statements s
          join pg_database d on d.oid = s.dbid
          where d.datname = current_database()
          order by s.shared_blks_read desc, s.total_exec_time desc
          limit 10
        ) x
      $q$ into statements;
    exception
      when undefined_column then
        begin
          execute $q$
            select coalesce(jsonb_agg(x), '[]'::jsonb)
            from (
              select
                s.queryid::text as queryid,
                s.calls,
                round(s.total_time::numeric, 2) as total_ms,
                round(s.mean_time::numeric, 2) as mean_ms,
                s.rows,
                s.shared_blks_hit,
                s.shared_blks_read,
                s.temp_blks_written,
                s.temp_blks_read
              from pg_stat_statements s
              join pg_database d on d.oid = s.dbid
              where d.datname = current_database()
              order by s.shared_blks_read desc, s.total_time desc
              limit 10
            ) x
          $q$ into statements;
        exception
          when others then
            statements := '[]'::jsonb;
            statements_on := false;
        end;
      when others then
        statements := '[]'::jsonb;
        statements_on := false;
    end;
  end if;

  select jsonb_build_object(
    'collected_at', now(),
    'statements_available', statements_on,
    'database', (
      select jsonb_build_object(
        'blks_hit', d.blks_hit,
        'blks_read', d.blks_read,
        'buffer_hit_ratio_pct', case
          when (d.blks_hit + d.blks_read) > 0
            then round((d.blks_hit::numeric / (d.blks_hit + d.blks_read)) * 100, 2)
          else null
        end,
        'tup_returned', d.tup_returned,
        'tup_fetched', d.tup_fetched,
        'tup_inserted', d.tup_inserted,
        'tup_updated', d.tup_updated,
        'tup_deleted', d.tup_deleted,
        'temp_files', d.temp_files,
        'temp_bytes', d.temp_bytes,
        'deadlocks', d.deadlocks,
        'conflicts', d.conflicts,
        'xact_commit', d.xact_commit,
        'xact_rollback', d.xact_rollback
      )
      from pg_stat_database d
      where d.datname = current_database()
    ),
    'connections', jsonb_build_object(
      'total', (select count(*) from pg_stat_activity where datname = current_database()),
      'active', (select count(*) from pg_stat_activity where datname = current_database() and state = 'active'),
      'idle', (select count(*) from pg_stat_activity where datname = current_database() and state = 'idle'),
      'idle_in_transaction', (
        select count(*) from pg_stat_activity
        where datname = current_database() and state = 'idle in transaction'
      ),
      'waiting_on_lock', (
        select count(*) from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'
      ),
      'long_running_active_30s', (
        select count(*) from pg_stat_activity
        where datname = current_database()
          and state = 'active'
          and now() - query_start > interval '30 seconds'
          and pid <> pg_backend_pid()
      ),
      'max_connections', (
        select setting::int from pg_settings where name = 'max_connections'
      )
    ),
    'table_io', coalesce((
      select jsonb_agg(x)
      from (
        select
          schemaname,
          relname as table_name,
          seq_scan,
          idx_scan,
          n_live_tup,
          n_dead_tup,
          n_mod_since_analyze,
          last_autovacuum,
          last_autoanalyze,
          heap_blks_read,
          heap_blks_hit,
          case
            when (heap_blks_hit + heap_blks_read) > 0
              then round((heap_blks_hit::numeric / (heap_blks_hit + heap_blks_read)) * 100, 2)
            else null
          end as buffer_hit_ratio_pct
        from (
          select
            t.schemaname,
            t.relname,
            t.seq_scan,
            t.idx_scan,
            t.n_live_tup,
            t.n_dead_tup,
            t.n_mod_since_analyze,
            t.last_autovacuum,
            t.last_autoanalyze,
            coalesce(i.heap_blks_read, 0) as heap_blks_read,
            coalesce(i.heap_blks_hit, 0) as heap_blks_hit
          from pg_stat_user_tables t
          left join pg_statio_user_tables i
            on i.relid = t.relid
          where t.schemaname = 'public'
        ) s
        order by s.heap_blks_read desc, s.seq_scan desc
        limit 15
      ) x
    ), '[]'::jsonb),
    'index_io', coalesce((
      select jsonb_agg(x)
      from (
        select
          schemaname,
          relname as table_name,
          indexrelname as index_name,
          idx_scan,
          idx_blks_read,
          idx_blks_hit
        from pg_statio_user_indexes
        where schemaname = 'public'
        order by idx_blks_read desc
        limit 15
      ) x
    ), '[]'::jsonb),
    'bloat_candidates', coalesce((
      select jsonb_agg(x)
      from (
        select
          schemaname,
          relname as table_name,
          n_live_tup,
          n_dead_tup,
          last_autovacuum,
          case
            when n_live_tup > 0 then round((n_dead_tup::numeric / n_live_tup) * 100, 2)
            else 0
          end as dead_tuple_pct
        from pg_stat_user_tables
        where schemaname = 'public'
        order by n_dead_tup desc
        limit 10
      ) x
    ), '[]'::jsonb),
    'slow_queries', statements,
    'work_engine_tables', coalesce((
      select jsonb_agg(x)
      from (
        select
          relname as table_name,
          seq_scan,
          idx_scan,
          n_tup_ins,
          n_tup_upd,
          n_live_tup
        from pg_stat_user_tables
        where schemaname = 'public'
          and relname in (
            'work_events',
            'work_items',
            'work_engine_scheduler_runs'
          )
        order by relname
      ) x
    ), '[]'::jsonb)
  ) into result;

  return result;
end;
$$;

comment on function public.platform_observability_disk_io_facts() is
  'Read-only Postgres IO statistics for Platform Owner. No query text or tenant payloads.';

revoke all on function public.platform_observability_disk_io_facts() from public;
revoke all on function public.platform_observability_disk_io_facts() from anon, authenticated;
grant execute on function public.platform_observability_disk_io_facts() to service_role;
