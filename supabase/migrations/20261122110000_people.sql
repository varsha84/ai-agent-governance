-- Per-person tokens for the Runa Claude Code plugin's opt-in to report every folder (ADR 0016). Runs as the database owner, after
-- 20261122090000_monitoring_model.sql.

-- One row per person who ran /runa:connect. Only the token's hash is stored (SC-S4).
create table people (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  team_label  text not null,
  token_hash  text not null unique,
  created_at  timestamptz not null default now()
);

-- An agent reported through the plugin belongs to a person and a folder. The folder key is a hash of
-- the folder's path, computed on the laptop: the path itself never reaches us.
alter table agents add column person_id uuid references people(id);
alter table agents add column folder_key text;
-- True for a folder the plugin reported before anyone registered it with /runa:connect.
alter table agents add column discovered boolean not null default false;
create unique index agents_person_folder on agents (person_id, folder_key)
  where person_id is not null and folder_key is not null;

revoke all on people from public;
do $$
declare r text;
begin
  foreach r in array array['anon','authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on people from %I', r);
    end if;
  end loop;
end $$;
-- Append-only for the app: people are created, never edited or deleted through the API.
grant select, insert on people to trappetarn_app;
alter table people enable row level security;
create policy app_access on people to trappetarn_app using (true) with check (true);
