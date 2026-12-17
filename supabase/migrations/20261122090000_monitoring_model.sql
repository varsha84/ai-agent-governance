-- The monitoring model: ADRs 0009 (Bash programs, business process), 0010 (testing types),
-- 0011 (action levels) and 0012 (configuration snapshots). Spec: context/domain/monitoring-model.md.
-- Runs as the database owner, after 20261121170000_init.sql.

-- ADR 0009: the business process an agent serves, answered at connect.
alter table agents add column business_process text;

-- ADR 0009: Bash program names only (`gh`, `psql`), never a command's arguments.
alter table raw_events add column programs text[] not null default '{}';
alter table events add column programs text[] not null default '{}';

-- ADR 0012: one row per SessionStart that carried configuration hashes. Hashes only, never file content.
create table config_snapshots (
  id           uuid primary key default gen_random_uuid(),
  agent_id     uuid not null references agents(id),
  session_id   text not null,
  files        jsonb not null default '{}',
  received_at  timestamptz not null default clock_timestamp()
);
create index config_snapshots_agent_time on config_snapshots (agent_id, received_at);

-- ADR 0011: governance overrides of an action's level. Latest row per pattern is in force.
create table action_levels (
  id          uuid primary key default gen_random_uuid(),
  pattern     text not null,
  level       text not null check (level in ('low','medium','high','default')),
  changed_by  text not null,
  changed_at  timestamptz not null default now()
);
create index action_levels_pattern on action_levels (pattern, changed_at desc);

-- ADR 0010: the Testing tab's switch per testing type. Latest row per type is in force.
create table testing_settings (
  id            uuid primary key default gen_random_uuid(),
  testing_type  text not null check (testing_type in ('static','runtime','active')),
  enabled       boolean not null,
  changed_by    text not null,
  changed_at    timestamptz not null default now()
);
create index testing_settings_type on testing_settings (testing_type, changed_at desc);

-- Append-only, like the other evidence-bearing tables (SC-P9).
revoke all on config_snapshots, action_levels, testing_settings from public;
do $$
declare r text;
begin
  foreach r in array array['anon','authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on config_snapshots, action_levels, testing_settings from %I', r);
    end if;
  end loop;
end $$;
grant select, insert on config_snapshots, action_levels, testing_settings to trappetarn_app;

do $$
declare t text;
begin
  foreach t in array array['config_snapshots','action_levels','testing_settings'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy app_access on %I to trappetarn_app using (true) with check (true)', t);
  end loop;
end $$;
