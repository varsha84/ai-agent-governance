-- Employee directory imported from a CSV file (ADR 0017, ADR 0020). Runs as the database owner, after
-- 20261122120000_requests_and_decisions.sql.
--
-- Each upload is a snapshot: a directory_imports row plus one directory_people row per person. The
-- directory in force is the latest import of each source. Nothing is updated or deleted: a new upload
-- replaces the old one by being newer, and the old snapshot stays as a record of who owned what when.

create table directory_imports (
  id           uuid primary key default gen_random_uuid(),
  -- upload: a customer's own file. fixture: the sample company's made-up directory (SAMPLE DATA).
  source       text not null check (source in ('upload', 'fixture')),
  file_name    text,
  imported_by  text not null,
  people_count integer not null,
  imported_at  timestamptz not null default now()
);

create table directory_people (
  id                uuid primary key default gen_random_uuid(),
  import_id         uuid not null references directory_imports(id),
  full_name         text not null,
  -- full_name lower-cased, accents removed and spaces collapsed: what agent owner names are matched on.
  name_key          text not null,
  email             text,
  chat_handle       text,
  department        text,
  team              text,
  manager_name      text,
  employment_status text not null default 'active' check (employment_status in ('active', 'left'))
);
create index directory_people_import on directory_people (import_id, name_key);
create index directory_imports_latest on directory_imports (source, imported_at desc);

do $$
declare t text; r text;
begin
  foreach t in array array['directory_imports','directory_people'] loop
    execute format('revoke all on %I from public', t);
    foreach r in array array['anon','authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke all on %I from %I', t, r);
      end if;
    end loop;
    -- Append-only for the app: imports are added, never edited or deleted through the API.
    execute format('grant select, insert on %I to trappetarn_app', t);
    execute format('alter table %I enable row level security', t);
    execute format('create policy app_access on %I to trappetarn_app using (true) with check (true)', t);
  end loop;
end $$;
