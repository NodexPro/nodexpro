-- PERF-02: split cheap runtime facts from heavy disk-io diagnostics.
-- Replaces 243 internals of platform_observability_disk_io_facts without dropping metrics.
-- No business tables. service_role only. No query text.

create or replace function public.platform_observability_runtime_facts()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  result jsonb := '{}'::jsonb;
  database_facts jsonb := '{}'::jsonb;
  connections_facts jsonb := '{}'::jsonb;
begin
  begin
    select jsonb_build_object(
      'stats_reset', d.stats_reset,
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
    into database_facts
    from pg_stat_database d
    where d.datname = current_database();
  exception
    when others then
      database_facts := jsonb_build_object('available', false, 'reason', 'pg_stat_database is unavailable.');
  end;

  begin
    select jsonb_build_object(
      'total', count(*) filter (where datname = current_database()),
      'active', count(*) filter (where datname = current_database() and state = 'active'),
      'idle', count(*) filter (where datname = current_database() and state = 'idle'),
      'idle_in_transaction', count(*) filter (
        where datname = current_database() and state = 'idle in transaction'
      ),
      'waiting_on_lock', count(*) filter (
        where datname = current_database() and wait_event_type = 'Lock'
      ),
      'long_running_active_30s', count(*) filter (
        where datname = current_database()
          and state = 'active'
          and now() - query_start > interval '30 seconds'
          and pid <> pg_backend_pid()
      ),
      'blocked_sessions', count(*) filter (
        where datname = current_database()
          and wait_event_type = 'Lock'
          and pid <> pg_backend_pid()
      ),
      'max_connections', (select setting::int from pg_settings where name = 'max_connections')
    )
    into connections_facts
    from pg_stat_activity;
  exception
    when others then
      connections_facts := jsonb_build_object('available', false, 'reason', 'pg_stat_activity is unavailable.');
  end;

  result := jsonb_build_object(
    'collected_at', now(),
    'tier', 'runtime',
    'database', database_facts,
    'connections', connections_facts
  );
  return result;
end;
$$;

comment on function public.platform_observability_runtime_facts() is
  'Cheap Platform Owner runtime facts: pg_stat_database + one pg_stat_activity scan. No query text.';

revoke all on function public.platform_observability_runtime_facts() from public;
revoke all on function public.platform_observability_runtime_facts() from anon, authenticated;
grant execute on function public.platform_observability_runtime_facts() to service_role;

create or replace function public.platform_observability_disk_io_facts()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  result jsonb := '{}'::jsonb;
  statements_on boolean := false;
  statements jsonb := '[]'::jsonb;
  database_facts jsonb := '{}'::jsonb;
  wal_facts jsonb := jsonb_build_object('available', false, 'reason', 'pg_stat_wal is unavailable on this plan or version.');
  connections_facts jsonb := '{}'::jsonb;
  table_io jsonb := '[]'::jsonb;
  index_io jsonb := '[]'::jsonb;
  bloat_candidates jsonb := '[]'::jsonb;
  work_engine_tables jsonb := '[]'::jsonb;
  stats_reset timestamptz := null;
  statements_reason text := null;
begin
  -- is_local=true: work_mem applies only to this function call, not the session or cluster.
  perform set_config('work_mem', '16MB', true);
  statements_on := exists (select 1 from pg_extension where extname = 'pg_stat_statements');
  if not statements_on then
    statements_reason := 'pg_stat_statements extension is not installed.';
  end if;

  begin
    select d.stats_reset into stats_reset
    from pg_stat_database d
    where d.datname = current_database();
  exception
    when others then
      stats_reset := null;
  end;

  if statements_on then
    begin
      execute $q$
        select s.stats_reset
        from extensions.pg_stat_statements_info s
        limit 1
      $q$ into stats_reset;
    exception
      when others then
        null;
    end;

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
            s.shared_blks_written,
            s.temp_blks_written,
            s.temp_blks_read,
            s.wal_bytes
          from extensions.pg_stat_statements s
          join pg_database d on d.oid = s.dbid
          where d.datname = current_database()
            and (
              s.temp_blks_written > 0
              or s.shared_blks_read > 0
              or s.total_exec_time > 50
            )
          order by s.temp_blks_written desc, s.shared_blks_read desc, s.total_exec_time desc
          limit 20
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
                round(s.total_exec_time::numeric, 2) as total_ms,
                round(s.mean_exec_time::numeric, 2) as mean_ms,
                s.rows,
                s.shared_blks_hit,
                s.shared_blks_read,
                s.shared_blks_written,
                s.temp_blks_written,
                s.temp_blks_read
              from extensions.pg_stat_statements s
              join pg_database d on d.oid = s.dbid
              where d.datname = current_database()
                and (
                  s.temp_blks_written > 0
                  or s.shared_blks_read > 0
                  or s.total_exec_time > 50
                )
              order by s.temp_blks_written desc, s.shared_blks_read desc, s.total_exec_time desc
              limit 20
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
                  from extensions.pg_stat_statements s
                  join pg_database d on d.oid = s.dbid
                  where d.datname = current_database()
                    and (
                      s.temp_blks_written > 0
                      or s.shared_blks_read > 0
                      or s.total_time > 50
                    )
                  order by s.temp_blks_written desc, s.shared_blks_read desc, s.total_time desc
                  limit 20
                ) x
              $q$ into statements;
            exception
              when others then
                statements := '[]'::jsonb;
                statements_on := false;
                statements_reason := 'pg_stat_statements is not readable under the function owner or schema.';
            end;
          when others then
            statements := '[]'::jsonb;
            statements_on := false;
            statements_reason := 'pg_stat_statements is not readable under the function owner or schema.';
        end;
      when others then
        statements := '[]'::jsonb;
        statements_on := false;
        statements_reason := 'pg_stat_statements is not readable under the function owner or schema.';
    end;
  end if;

  begin
    select jsonb_build_object(
      'stats_reset', d.stats_reset,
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
    into database_facts
    from pg_stat_database d
    where d.datname = current_database();
  exception
    when others then
      database_facts := jsonb_build_object('available', false, 'reason', 'pg_stat_database is unavailable.');
  end;

  begin
    execute $q$
      select jsonb_build_object(
        'available', true,
        'wal_records', w.wal_records,
        'wal_fpi', w.wal_fpi,
        'wal_bytes', w.wal_bytes,
        'wal_buffers_full', w.wal_buffers_full,
        'wal_write', w.wal_write,
        'wal_sync', w.wal_sync,
        'stats_reset', w.stats_reset
      )
      from pg_stat_wal w
      limit 1
    $q$ into wal_facts;
  exception
    when others then
      wal_facts := jsonb_build_object(
        'available', false,
        'reason', 'pg_stat_wal is unavailable on this plan or version.'
      );
  end;

  begin
    select jsonb_build_object(
      'total', count(*) filter (where datname = current_database()),
      'active', count(*) filter (where datname = current_database() and state = 'active'),
      'idle', count(*) filter (where datname = current_database() and state = 'idle'),
      'idle_in_transaction', count(*) filter (
        where datname = current_database() and state = 'idle in transaction'
      ),
      'waiting_on_lock', count(*) filter (
        where datname = current_database() and wait_event_type = 'Lock'
      ),
      'long_running_active_30s', count(*) filter (
        where datname = current_database()
          and state = 'active'
          and now() - query_start > interval '30 seconds'
          and pid <> pg_backend_pid()
      ),
      'blocked_sessions', count(*) filter (
        where datname = current_database()
          and wait_event_type = 'Lock'
          and pid <> pg_backend_pid()
      ),
      'blocking_sessions', (
        select count(distinct blocking.pid)
        from pg_locks blocked
        join pg_locks blocking
          on blocking.locktype = blocked.locktype
         and blocking.database is not distinct from blocked.database
         and blocking.relation is not distinct from blocked.relation
         and blocking.page is not distinct from blocked.page
         and blocking.tuple is not distinct from blocked.tuple
         and blocking.virtualxid is not distinct from blocked.virtualxid
         and blocking.transactionid is not distinct from blocked.transactionid
         and blocking.classid is not distinct from blocked.classid
         and blocking.objid is not distinct from blocked.objid
         and blocking.objsubid is not distinct from blocked.objsubid
         and blocking.pid <> blocked.pid
        where not blocked.granted
          and blocking.granted
      ),
      'max_connections', (select setting::int from pg_settings where name = 'max_connections')
    )
    into connections_facts
    from pg_stat_activity;
  exception
    when others then
      connections_facts := jsonb_build_object('available', false, 'reason', 'pg_stat_activity is unavailable.');
  end;

  begin
    select coalesce(jsonb_agg(x), '[]'::jsonb)
    into table_io
    from (
      select
        t.schemaname,
        t.relname as table_name,
        t.seq_scan,
        t.idx_scan,
        t.n_tup_ins,
        t.n_tup_upd,
        t.n_tup_del,
        t.n_live_tup,
        t.n_dead_tup,
        t.n_mod_since_analyze,
        t.last_autovacuum,
        t.last_autoanalyze,
        coalesce(i.heap_blks_read, 0) as heap_blks_read,
        coalesce(i.heap_blks_hit, 0) as heap_blks_hit,
        case
          when (coalesce(i.heap_blks_hit, 0) + coalesce(i.heap_blks_read, 0)) > 0
            then round((coalesce(i.heap_blks_hit, 0)::numeric / (coalesce(i.heap_blks_hit, 0) + coalesce(i.heap_blks_read, 0))) * 100, 2)
          else null
        end as buffer_hit_ratio_pct
      from pg_stat_user_tables t
      left join pg_statio_user_tables i on i.relid = t.relid
      where t.schemaname = 'public'
      order by coalesce(i.heap_blks_read, 0) desc, t.n_tup_upd desc, t.seq_scan desc
      limit 15
    ) x;
  exception
    when others then
      table_io := '[]'::jsonb;
  end;

  begin
    select coalesce(jsonb_agg(x), '[]'::jsonb)
    into index_io
    from (
      select
        io.schemaname,
        io.relname as table_name,
        io.indexrelname as index_name,
        coalesce(st.idx_scan, 0) as idx_scan,
        io.idx_blks_read,
        io.idx_blks_hit
      from pg_statio_user_indexes io
      left join pg_stat_user_indexes st on st.indexrelid = io.indexrelid
      where io.schemaname = 'public'
      order by io.idx_blks_read desc, coalesce(st.idx_scan, 0) desc
      limit 15
    ) x;
  exception
    when others then
      index_io := '[]'::jsonb;
  end;

  begin
    select coalesce(jsonb_agg(x), '[]'::jsonb)
    into bloat_candidates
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
    ) x;
  exception
    when others then
      bloat_candidates := '[]'::jsonb;
  end;

  begin
    select coalesce(jsonb_agg(x), '[]'::jsonb)
    into work_engine_tables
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
          'work_engine_scheduler_runs',
          'platform_translation_keys'
        )
      order by relname
    ) x;
  exception
    when others then
      work_engine_tables := '[]'::jsonb;
  end;

  result := jsonb_build_object(
    'collected_at', now(),
    'stats_reset', stats_reset,
    'statements_available', statements_on,
    'statements_reason', statements_reason,
    'database', database_facts,
    'wal', wal_facts,
    'connections', connections_facts,
    'table_io', coalesce(table_io, '[]'::jsonb),
    'index_io', coalesce(index_io, '[]'::jsonb),
    'bloat_candidates', coalesce(bloat_candidates, '[]'::jsonb),
    'slow_queries', coalesce(statements, '[]'::jsonb),
    'work_engine_tables', coalesce(work_engine_tables, '[]'::jsonb)
  );

  return result;
end;
$$;

comment on function public.platform_observability_disk_io_facts() is
  'Heavy Platform Owner diagnostics. Same payload keys as 243. Restricted pg_stat_statements sort. No query text.';

revoke all on function public.platform_observability_disk_io_facts() from public;
revoke all on function public.platform_observability_disk_io_facts() from anon, authenticated;
grant execute on function public.platform_observability_disk_io_facts() to service_role;
