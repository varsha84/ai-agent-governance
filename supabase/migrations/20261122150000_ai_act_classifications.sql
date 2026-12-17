-- ADR 0029: a person confirms or overrides the EU AI Act level Runa suggests for an agent.
-- Runs as the database owner. Additive only: before it runs, agents show Runa's suggestion and the
-- confirm button says the migration is missing.

-- Append-only: the latest row per agent is its confirmed level; earlier rows are the history.
create table ai_act_classifications (
  id               uuid primary key default gen_random_uuid(),
  agent_id         uuid not null references agents(id),
  level            text not null check (level in ('unacceptable','high','limited','minimal')),
  -- What Runa suggested when the person decided: a later change in the suggestion asks for a re-review.
  suggested_level  text not null check (suggested_level in ('unacceptable','high','limited','minimal')),
  reason           text not null check (length(reason) between 1 and 500),
  decided_by       text not null,
  decided_at       timestamptz not null default clock_timestamp()
);
create index ai_act_classifications_agent_time on ai_act_classifications (agent_id, decided_at desc);

revoke all on ai_act_classifications from public;
do $$
declare r text;
begin
  foreach r in array array['anon','authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on ai_act_classifications from %I', r);
    end if;
  end loop;
end $$;
grant select, insert on ai_act_classifications to trappetarn_app;
alter table ai_act_classifications enable row level security;
create policy app_access on ai_act_classifications to trappetarn_app using (true) with check (true);
