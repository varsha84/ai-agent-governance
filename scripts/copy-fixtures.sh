#!/usr/bin/env bash
# Copies every sample agent (source = fixture), with all its rows and the sample directory, from a local database
# where `pnpm seed` just ran (the real ingest code and policy engine wrote it) into another database, in bulk.
# Used by the reset-demo GitHub Action: replaying the seed against the deployed database from GitHub's runners
# takes about two hours; seeding next to the runner and copying takes minutes.
#   scripts/copy-fixtures.sh <source admin url> <target url>
# The target role only needs INSERT (the app role is enough). Rows go through a temporary table, because COPY
# can't write into a table with row-level security. The usage summaries aren't copied: the events trigger
# rebuilds them on the target. Refuses if the target already has sample agents.
set -euo pipefail
export SRC="$1"
DST="$2"

existing=$(psql "$DST" -Atc "select count(*) from agents where source = 'fixture'")
if [ "$existing" != "0" ]; then
  echo "The target already has $existing sample agents. Delete them first." >&2
  exit 1
fi

fixture="agent_id in (select id from agents where source = 'fixture')"
fixture_import="import_id in (select id from directory_imports where source = 'fixture')"
# table|which rows|order (events in time order, so the summary trigger sees them as they happened)
TABLES=(
  "agents|source = 'fixture'|"
  "agent_connectors|$fixture|"
  "scheduled_tasks|$fixture|"
  "instruction_reviews|$fixture|"
  "exceptions|$fixture|"
  "raw_events|$fixture|"
  "events|$fixture|order by occurred_at"
  "evidence|$fixture|"
  "config_snapshots|$fixture|"
  "agent_decisions|$fixture|"
  "owner_requests|$fixture|"
  "owner_request_closures|$fixture|"
  "ai_act_classifications|$fixture|"
  "directory_imports|source = 'fixture'|"
  "directory_people|$fixture_import|"
)

for entry in "${TABLES[@]}"; do
  IFS='|' read -r table where order <<<"$entry"
  cols=$(psql "$DST" -Atc "select string_agg(quote_ident(column_name), ',' order by ordinal_position)
    from information_schema.columns where table_schema = 'public' and table_name = '$table'")
  export COPY_SQL="copy (select $cols from public.$table where $where) to stdout"
  started=$(date +%s)
  psql "$DST" -v ON_ERROR_STOP=1 -q <<SQL
begin;
set local statement_timeout = 0;
create temp table _copy (like public.$table) on commit drop;
\copy _copy ($cols) from program 'psql "\$SRC" -Atc "\$COPY_SQL"'
insert into public.$table ($cols) select $cols from _copy $order;
commit;
SQL
  echo "$table: $(psql "$SRC" -Atc "select count(*) from public.$table where $where") rows in $(( $(date +%s) - started )) s"
done
