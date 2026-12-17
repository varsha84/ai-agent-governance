-- ADR 0052: the owner replied to a request (Open employee tasks). Recorded by a person on the
-- governance team; Runa does not read email or chat. Additive only: before this runs the tab still
-- works and every open request shows "Message sent".
create table owner_request_replies (
  id           uuid primary key default gen_random_uuid(),
  request_id   uuid not null references owner_requests(id),
  agent_id     uuid not null references agents(id),
  recorded_by  text not null,
  note         text,
  replied_at   timestamptz not null default clock_timestamp()
);
create index owner_request_replies_request on owner_request_replies (request_id, replied_at desc);

-- Append-only, like the other evidence-bearing tables (SC-P9).
revoke all on owner_request_replies from public;
do $$
declare r text;
begin
  foreach r in array array['anon','authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on owner_request_replies from %I', r);
    end if;
  end loop;
end $$;
grant select, insert on owner_request_replies to trappetarn_app;
alter table owner_request_replies enable row level security;
create policy app_access on owner_request_replies to trappetarn_app using (true) with check (true);
