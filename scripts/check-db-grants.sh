#!/usr/bin/env bash
# SC-P9: the app role can insert evidence but can never update or delete it.
# Usage: DATABASE_URL=<app-role url> scripts/check-db-grants.sh   (after scripts/db-test.sh start)
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL to the trappetarn_app connection string}"

q() { psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -qtA -c "$1"; }
must_fail() {
  if psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -qtA -c "$1" >/dev/null 2>&1; then
    echo "FAIL: allowed: $1" >&2; exit 1
  fi
}

AGENT=$(q "insert into agents (name, team_label, source) values ('grant-check','ci','fixture') returning id;")
q "insert into evidence (agent_id, control_id, status, reason) values ('$AGENT','INV-1','pass','grant check');" >/dev/null
for t in evidence events raw_events exceptions policy_settings config_snapshots action_levels testing_settings people agent_decisions owner_requests owner_request_closures directory_imports directory_people risk_level_settings; do
  must_fail "update $t set id = id;"
  must_fail "delete from $t;"
done
must_fail "delete from agents;"
# ADR 0030: the usage summaries are written only by the trigger on events; the app role only reads them.
for t in agent_usage_actions agent_usage_sessions; do
  must_fail "update $t set agent_id = agent_id;"
  must_fail "delete from $t;"
done
must_fail "insert into agent_usage_actions (agent_id, kind, name) values ('$AGENT', 'tool', 'x');"
echo "OK: append-only grants hold for trappetarn_app"
