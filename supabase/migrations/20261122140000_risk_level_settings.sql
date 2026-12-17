-- ADR 0025: the governance team moves a Risk levels row to another level to match internal policy.
-- The latest row per item is in force; 'default' puts it back. Append-only: the history is the audit trail.
-- Runs as the database owner, after 20261122130000_directory.sql.

create table risk_level_settings (
  id          uuid primary key default gen_random_uuid(),
  item_key    text not null check (item_key ~ '^[a-z_]+\.[a-z_]+$'),
  level       text not null check (level in ('unacceptable','high','limited','minimal','default')),
  changed_by  text not null check (length(changed_by) between 1 and 80),
  changed_at  timestamptz not null default now()
);
create index risk_level_settings_item on risk_level_settings (item_key, changed_at desc);

do $$
declare r text;
begin
  execute 'revoke all on risk_level_settings from public';
  foreach r in array array['anon','authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on risk_level_settings from %I', r);
    end if;
  end loop;
end $$;
grant select, insert on risk_level_settings to trappetarn_app;
alter table risk_level_settings enable row level security;
create policy app_access on risk_level_settings to trappetarn_app using (true) with check (true);
