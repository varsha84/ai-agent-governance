-- trappetarn initial schema. Spec: context/engineering/architecture.md (data model, security).
-- Runs as the database owner. The app connects as trappetarn_app, which cannot UPDATE or DELETE
-- append-only tables (SC-P9). Its LOGIN password is set outside migrations (see apps/web/README.md).

create extension if not exists pgcrypto;

-- ---------- Role ----------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'trappetarn_app') then
    create role trappetarn_app nologin;
  end if;
end $$;

-- ---------- Tables ----------
create table agents (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  owner_name      text,
  purpose         text,
  team_label      text not null,
  show_in_demo    boolean not null default false,
  folder_name     text,
  platform        text not null default 'claude_code'
                  check (platform in ('claude_code','chatgpt','copilot_studio','gemini','n8n','other')),
  source          text not null check (source in ('hooks','api','manual','fixture')),
  token_hash      text unique,
  registered_at   timestamptz not null default now(),
  last_seen_at    timestamptz,
  allowed_tools   text[] not null default '{}',
  default_mode    text,
  approved_at     timestamptz,
  approved_by     text,
  flagged         boolean not null default false,
  created_at      timestamptz not null default now()
);

create table agent_connectors (
  agent_id  uuid not null references agents(id),
  server    text not null,
  tools     text[] not null default '{}',
  primary key (agent_id, server)
);

create table scheduled_tasks (
  agent_id       uuid not null references agents(id),
  name           text not null,
  schedule_text  text not null default '',
  primary key (agent_id, name)
);

create table policy_settings (
  id          uuid primary key default gen_random_uuid(),
  control_id  text not null,
  enabled     boolean not null,
  params      jsonb not null default '{}',
  changed_by  text not null,
  changed_at  timestamptz not null default now()
);

create table instruction_reviews (
  id                 uuid primary key default gen_random_uuid(),
  agent_id           uuid not null references agents(id),
  instructions_hash  text not null,
  status             text not null check (status in ('pending','done','failed','declined')),
  findings           jsonb not null default '[]',
  model              text,
  reviewed_at        timestamptz,
  created_at         timestamptz not null default now()
);

create table exceptions (
  id          uuid primary key default gen_random_uuid(),
  agent_id    uuid not null references agents(id),
  tool_name   text not null,
  reason      text not null,
  granted_by  text not null,
  granted_at  timestamptz not null default now()
);

-- Claude Code adapter input: metadata only (ingestion.md). No content columns exist on purpose.
create table raw_events (
  id               uuid primary key default gen_random_uuid(),
  agent_id         uuid not null references agents(id),
  session_id       text not null,
  hook_event       text not null,
  tool_name        text,
  tool_use_id      text,
  permission_mode  text,
  received_at      timestamptz not null default clock_timestamp()
);

-- Normalized, platform-neutral. The only table policies read.
create table events (
  id           uuid primary key default gen_random_uuid(),
  agent_id     uuid not null references agents(id),
  session_id   text not null,
  type         text not null check (type in ('session_start','tool_run','permission_request','session_end')),
  tool_name    text,
  connector    text,
  tool_class   text check (tool_class in ('external_write','external_read','local_write','internal')),
  approval     text check (approval in ('human','autonomous')),
  reported_by  text not null check (reported_by in ('harness','self_reported')),
  occurred_at  timestamptz not null default clock_timestamp()
);

-- Append-only evidence log.
create table evidence (
  id                uuid primary key default gen_random_uuid(),
  agent_id          uuid not null references agents(id),
  control_id        text not null,
  status            text not null check (status in ('pass','fail','not_applicable','no_data')),
  reason            text not null,
  fix_prompt        text,
  event_ids         uuid[] not null default '{}',
  sources           text[] not null default '{}',
  window_start      timestamptz,
  window_end        timestamptz,
  policy_params     jsonb not null default '{}',
  evaluated_at      timestamptz not null default clock_timestamp(),
  prev_hash         text,
  hash              text
);

-- ---------- Indexes ----------
create index raw_events_agent_session on raw_events (agent_id, session_id, received_at);
create index events_agent_time on events (agent_id, occurred_at);
create index evidence_agent_control_time on evidence (agent_id, control_id, evaluated_at desc);
create index instruction_reviews_agent on instruction_reviews (agent_id, created_at desc);
create index policy_settings_control on policy_settings (control_id, changed_at desc);

-- ---------- Access ----------
-- Nobody but the owner and trappetarn_app gets anything. In Supabase this also locks out the
-- public API roles (anon, authenticated): RLS is on and they have no policies.
revoke all on all tables in schema public from public;
do $$
declare r text;
begin
  foreach r in array array['anon','authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on all tables in schema public from %I', r);
    end if;
  end loop;
end $$;

grant usage on schema public to trappetarn_app;

-- Mutable tables.
grant select, insert, update on agents to trappetarn_app;
grant select, insert, delete on agent_connectors, scheduled_tasks to trappetarn_app;
grant select, insert, update on instruction_reviews to trappetarn_app;

-- Append-only tables: SELECT and INSERT only (SC-P9).
grant select, insert on raw_events, events, evidence, exceptions, policy_settings to trappetarn_app;

-- Row-level security on every table, with one policy for the app role only.
do $$
declare t text;
begin
  foreach t in array array['agents','agent_connectors','scheduled_tasks','policy_settings',
    'instruction_reviews','exceptions','raw_events','events','evidence'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy app_access on %I to trappetarn_app using (true) with check (true)', t);
  end loop;
end $$;
