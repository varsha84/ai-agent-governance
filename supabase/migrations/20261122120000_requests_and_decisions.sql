-- F26 decisions (approve, flag, retire) and F33 requests to owners. ADR 0021.
-- Runs as the database owner, after 20261122110000_people.sql. Additive only: the app keeps
-- working before this runs (the Requests tab then says the migration is missing).

-- F26: an agent the governance team retired. Its token stops working; its evidence is kept.
alter table agents add column decommissioned_at timestamptz;
alter table agents add column decommissioned_by text;

-- F26: every approve, flag, unflag, retire and reactivate, with who and when. Append-only.
create table agent_decisions (
  id          uuid primary key default gen_random_uuid(),
  agent_id    uuid not null references agents(id),
  decision    text not null check (decision in ('approved','approval_revoked','flagged','unflagged','retired')),
  decided_by  text not null,
  note        text,
  decided_at  timestamptz not null default clock_timestamp()
);
create index agent_decisions_agent_time on agent_decisions (agent_id, decided_at desc);

-- F33: a request to an agent's owner. `fix` names the failing policy; `retire` asks to decommission.
-- Sent by a person, or by Runa itself when a policy starts failing (requested_by = 'Runa').
create table owner_requests (
  id            uuid primary key default gen_random_uuid(),
  agent_id      uuid not null references agents(id),
  kind          text not null check (kind in ('fix','retire')),
  control_id    text,
  requested_by  text not null,
  requested_at  timestamptz not null default clock_timestamp()
);
create index owner_requests_agent on owner_requests (agent_id, requested_at desc);

-- F33: a request closed by hand (withdrawn). Fixed and retired are derived from evidence and the agent.
create table owner_request_closures (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references owner_requests(id),
  agent_id    uuid not null references agents(id),
  closed_by   text not null,
  closed_at   timestamptz not null default clock_timestamp()
);
create index owner_request_closures_request on owner_request_closures (request_id);

-- Append-only, like the other evidence-bearing tables (SC-P9).
revoke all on agent_decisions, owner_requests, owner_request_closures from public;
do $$
declare r text;
begin
  foreach r in array array['anon','authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on agent_decisions, owner_requests, owner_request_closures from %I', r);
    end if;
  end loop;
end $$;
grant select, insert on agent_decisions, owner_requests, owner_request_closures to trappetarn_app;

do $$
declare t text;
begin
  foreach t in array array['agent_decisions','owner_requests','owner_request_closures'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy app_access on %I to trappetarn_app using (true) with check (true)', t);
  end loop;
end $$;
