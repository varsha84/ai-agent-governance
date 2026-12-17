-- Per-agent usage summaries, kept up to date on ingest (ADR 0030). Runs as the database owner, after
-- 20261122150000_ai_act_classifications.sql.
--
-- The inventory, findings and Policy manager need, for every agent, which tools, connectors and Bash
-- programs it ran, and per session when it started, whether it ended and which connectors it used.
-- Working that out from `events` on every dashboard poll scanned every event (340,000+ with the sample
-- data) and, under load, kept the database busy for minutes. These two tables hold the answer instead.
-- They are derived data: a trigger on `events` fills them, the app can only read them, and `events`
-- stays the record.

create table agent_usage_actions (
  agent_id  uuid not null references agents(id),
  -- tool: a tool_run's tool_name. connector: a tool_run's connector. program: a Bash program it ran.
  kind      text not null check (kind in ('tool', 'connector', 'program')),
  name      text not null,
  primary key (agent_id, kind, name)
);

create table agent_usage_sessions (
  agent_id    uuid not null references agents(id),
  session_id  text not null,
  -- Earliest session_start; null while only other events of the session have arrived.
  started_at  timestamptz,
  finished    boolean not null default false,
  -- Distinct connectors its tool runs used, sorted.
  connectors  text[] not null default '{}',
  primary key (agent_id, session_id)
);

-- Statement-level, so a batch of events (the generic adapter, the sample seed) costs two upserts,
-- not two per row. Rows are written in key order so concurrent batches can't deadlock each other.
-- SECURITY DEFINER: the trigger writes as the owner, so the app role needs no write grant here.
create or replace function summarise_new_events() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into agent_usage_actions (agent_id, kind, name)
  select distinct agent_id, kind, name from (
    select agent_id, 'tool' as kind, tool_name as name from new_events
      where type = 'tool_run' and tool_name is not null
    union all
    select agent_id, 'connector', connector from new_events
      where type = 'tool_run' and connector is not null
    union all
    select e.agent_id, 'program', p from new_events e, unnest(e.programs) as p
      where e.type = 'tool_run'
  ) x
  order by agent_id, kind, name
  on conflict do nothing;

  insert into agent_usage_sessions as s (agent_id, session_id, started_at, finished, connectors)
  select agent_id, session_id,
    min(occurred_at) filter (where type = 'session_start'),
    bool_or(type = 'session_end'),
    coalesce(array_agg(distinct connector) filter (where type = 'tool_run' and connector is not null), '{}')
  from new_events
  group by agent_id, session_id
  order by agent_id, session_id
  on conflict (agent_id, session_id) do update set
    started_at = least(s.started_at, excluded.started_at),
    finished = s.finished or excluded.finished,
    connectors = case
      when excluded.connectors <@ s.connectors then s.connectors
      else array(select distinct c from unnest(s.connectors || excluded.connectors) as c order by c)
    end
  -- Most events change nothing here (a tool run on a session already summarised): skip the rewrite.
  where excluded.started_at < s.started_at
     or (s.started_at is null and excluded.started_at is not null)
     or (excluded.finished and not s.finished)
     or not (excluded.connectors <@ s.connectors);
  return null;
end $$;

create trigger events_usage_summaries
  after insert on events
  referencing new table as new_events
  for each statement execute function summarise_new_events();

-- Backfill from the events already stored. Applied in one transaction (Supabase apply_migration), the
-- trigger's lock blocks new inserts into events until commit. If statements commit one by one instead
-- (psql -f), an event can land between trigger and backfill; the backfill therefore merges into rows the
-- trigger made, the same way the trigger does, so nothing is lost either way.
insert into agent_usage_actions (agent_id, kind, name)
select distinct agent_id, kind, name from (
  select agent_id, 'tool' as kind, tool_name as name from events
    where type = 'tool_run' and tool_name is not null
  union all
  select agent_id, 'connector', connector from events
    where type = 'tool_run' and connector is not null
  union all
  select e.agent_id, 'program', p from events e, unnest(e.programs) as p
    where e.type = 'tool_run'
) x
on conflict do nothing;

insert into agent_usage_sessions (agent_id, session_id, started_at, finished, connectors)
select agent_id, session_id,
  min(occurred_at) filter (where type = 'session_start'),
  bool_or(type = 'session_end'),
  coalesce(array_agg(distinct connector) filter (where type = 'tool_run' and connector is not null), '{}')
from events
group by agent_id, session_id
on conflict (agent_id, session_id) do update set
  started_at = least(agent_usage_sessions.started_at, excluded.started_at),
  finished = agent_usage_sessions.finished or excluded.finished,
  connectors = array(
    select distinct c from unnest(agent_usage_sessions.connectors || excluded.connectors) as c order by c);

-- Nobody but the owner and the app; the app reads the summaries, only the trigger writes them.
grant select on agent_usage_actions, agent_usage_sessions to trappetarn_app;
do $$
declare t text; r text;
begin
  foreach t in array array['agent_usage_actions', 'agent_usage_sessions'] loop
    execute format('revoke all on %I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke all on %I from %I', t, r);
      end if;
    end loop;
    execute format('alter table %I enable row level security', t);
    execute format('create policy app_access on %I to trappetarn_app using (true)', t);
  end loop;
end $$;

-- The latest evidence per agent and control (lib/repository.ts latestEvidence) is picked from this index
-- alone, without sorting every evidence row. It has the old index's columns first, so it replaces it.
create index evidence_latest on evidence (agent_id, control_id, evaluated_at desc, id desc);
drop index evidence_agent_control_time;

-- A query the app has given up on must not keep running. lib/db.ts abandons a read after 10 s on fresh
-- connections, or 5 s plus one retry on a pool that went quiet; without a server-side limit the
-- abandoned query kept scanning, and kept writing to a socket nobody read (ClientWrite), for minutes.
-- At 8 s Postgres ends a slow query first, with a clear error instead of an abandoned socket, and far
-- below Vercel's function limit. Supabase gives its own API roles the same 8 s. Pooled connections
-- pick this up when they next log in.
alter role trappetarn_app set statement_timeout = '8s';
