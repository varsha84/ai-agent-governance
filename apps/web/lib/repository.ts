/**
 * All SQL the API runs. Rows use the snake_case names of packages/controls/src/types.ts.
 * The app role may not UPDATE or DELETE append-only tables; nothing here tries to.
 */
import type {
  AiActLevel,
  ActionLevel,
  ActionLevelSetting,
  Agent,
  AgentSource,
  Approval,
  Connector,
  ControlId,
  EvidenceRecord,
  EvidenceSource,
  InstructionReview,
  NormalizedEvent,
  NormalizedEventType,
  Platform,
  PolicyResult,
  PolicySetting,
  PolicyStatus,
  RawHookEvent,
  ScheduledTask,
  SessionUsage,
  ConfigSnapshot,
  DirectoryImportView,
  DirectoryPersonView,
  EmploymentStatus,
  Person,
  TestingSetting,
  TestingType,
  ToolClass,
  ToolException,
} from "@trappetarn/controls";
import { heavyRead, sql, type Sql } from "./db";
import { nameKey } from "./directory";
import type { ValidRegistration } from "./validation";
import type { RiskLevelSetting } from "./risk-levels";

type Row = Record<string, unknown>;

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function isoOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : iso(value);
}

const AGENT_COLUMNS = `id, name, owner_name, purpose, business_process, team_label, show_in_demo, folder_name, platform, source,
  registered_at, last_seen_at, allowed_tools, default_mode, approved_at, approved_by, flagged, discovered,
  (to_jsonb(agents) ->> 'decommissioned_at') as decommissioned_at,
  (to_jsonb(agents) ->> 'decommissioned_by') as decommissioned_by`;
// Read through to_jsonb so these queries also work before migration 20261122120000 adds the columns.

function toAgent(r: Row): Agent {
  return {
    id: r.id as string,
    name: r.name as string,
    owner_name: (r.owner_name as string | null) ?? null,
    purpose: (r.purpose as string | null) ?? null,
    business_process: (r.business_process as string | null) ?? null,
    team_label: r.team_label as string,
    show_in_demo: Boolean(r.show_in_demo),
    folder_name: (r.folder_name as string | null) ?? null,
    platform: r.platform as Platform,
    source: r.source as AgentSource,
    registered_at: iso(r.registered_at),
    last_seen_at: isoOrNull(r.last_seen_at),
    allowed_tools: (r.allowed_tools as string[]) ?? [],
    default_mode: (r.default_mode as string | null) ?? null,
    approved_at: isoOrNull(r.approved_at),
    approved_by: (r.approved_by as string | null) ?? null,
    flagged: Boolean(r.flagged),
    decommissioned_at: isoOrNull(r.decommissioned_at),
    discovered: Boolean(r.discovered),
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

// ---------- Agents ----------

async function writeConnectorsAndTasks(tx: Sql, agentId: string, reg: ValidRegistration) {
  for (const c of reg.connectors) {
    await tx`insert into agent_connectors (agent_id, server, tools)
             values (${agentId}, ${c.server}, ${c.tools})`;
  }
  for (const t of reg.scheduled_tasks) {
    await tx`insert into scheduled_tasks (agent_id, name, schedule_text)
             values (${agentId}, ${t.name}, ${t.schedule})`;
  }
}

export async function insertAgent(
  reg: ValidRegistration,
  source: AgentSource,
  /** The agent's own token hash; null for a folder registered through the plugin (ADR 0016). */
  tokenHash: string | null,
  /** The seed backdates sample agents; live registrations always use the database clock. */
  registeredAt: Date | null = null,
  /** ADR 0016: the person and folder a plugin registration belongs to. */
  folder: { personId: string; folderKey: string } | null = null,
): Promise<Agent> {
  return sql().begin(async (tx) => {
    const [row] = await tx.unsafe(
      `insert into agents (name, owner_name, purpose, team_label, show_in_demo, folder_name, platform,
         source, token_hash, allowed_tools, default_mode, registered_at, business_process, person_id,
         folder_key)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, coalesce($12::timestamptz, now()), $13, $14,
         $15)
       returning ${AGENT_COLUMNS}`,
      [
        reg.name,
        reg.owner_name,
        reg.purpose,
        reg.team_label,
        reg.show_in_demo,
        reg.folder_name,
        reg.platform,
        source,
        tokenHash,
        reg.allowed_tools,
        reg.default_mode,
        registeredAt,
        reg.business_process,
        folder?.personId ?? null,
        folder?.folderKey ?? null,
      ] as never[],
    );
    const agent = toAgent(row);
    await writeConnectorsAndTasks(tx as unknown as Sql, agent.id, reg);
    return agent;
  }) as Promise<Agent>;
}

/** PUT /v1/agents/self: replaces registration, connectors and tasks, and restarts the window. */
export async function replaceRegistration(
  agentId: string,
  reg: ValidRegistration,
  registeredAt: Date | null = null,
): Promise<Agent> {
  return sql().begin(async (tx) => {
    const [row] = await tx.unsafe(
      `update agents set name = $2, owner_name = $3, purpose = $4, team_label = $5, show_in_demo = $6,
         folder_name = $7, platform = $8, allowed_tools = $9, default_mode = $10,
         registered_at = coalesce($11::timestamptz, now()), business_process = $12, discovered = false
       where id = $1
       returning ${AGENT_COLUMNS}`,
      [
        agentId,
        reg.name,
        reg.owner_name,
        reg.purpose,
        reg.team_label,
        reg.show_in_demo,
        reg.folder_name,
        reg.platform,
        reg.allowed_tools,
        reg.default_mode,
        registeredAt,
        reg.business_process,
      ] as never[],
    );
    await tx`delete from agent_connectors where agent_id = ${agentId}`;
    await tx`delete from scheduled_tasks where agent_id = ${agentId}`;
    await writeConnectorsAndTasks(tx as unknown as Sql, agentId, reg);
    return toAgent(row);
  }) as Promise<Agent>;
}

export async function findAgentByTokenHash(tokenHash: string): Promise<Agent | null> {
  const rows = await sql().unsafe(
    `select ${AGENT_COLUMNS} from agents where token_hash = $1
       and (to_jsonb(agents) ->> 'decommissioned_at') is null`,
    [tokenHash],
  );
  return rows.length ? toAgent(rows[0]) : null;
}

export async function getAgent(id: string): Promise<Agent | null> {
  if (!isUuid(id)) return null;
  const rows = await sql().unsafe(`select ${AGENT_COLUMNS} from agents where id = $1`, [id]);
  return rows.length ? toAgent(rows[0]) : null;
}

export async function listAgents(includeFixtures: boolean): Promise<Agent[]> {
  const rows = await sql().unsafe(
    `select ${AGENT_COLUMNS} from agents
     where ($1 or source <> 'fixture') and (to_jsonb(agents) ->> 'decommissioned_at') is null
     order by created_at`,
    [includeFixtures],
  );
  return rows.map(toAgent);
}

/** Marks the agent as seen; records the folder name from `cwd` if registration didn't give one. */
export async function touchAgent(
  id: string,
  folderName: string | null,
  at: Date | null = null,
): Promise<void> {
  await sql()`update agents
              set last_seen_at = coalesce(${at}::timestamptz, now()),
                  folder_name = coalesce(folder_name, ${folderName})
              where id = ${id}`;
}

/**
 * Seed only: sets approval and flag on a sample agent. Refuses anything but `source = fixture`, so it
 * can never change a real agent's governance state. (F26 will add the real approval path.)
 */
export async function setFixtureGovernance(
  id: string,
  g: { approved_at: Date | null; approved_by: string | null; flagged: boolean },
): Promise<void> {
  const rows = await sql()`update agents
    set approved_at = ${g.approved_at}, approved_by = ${g.approved_by}, flagged = ${g.flagged}
    where id = ${id} and source = 'fixture' returning id`;
  if (rows.length !== 1) throw new Error(`setFixtureGovernance: ${id} is not a fixture agent`);
}

export async function connectorsFor(agentIds: string[]): Promise<Connector[]> {
  if (!agentIds.length) return [];
  const rows = await sql()`select agent_id, server, tools from agent_connectors
                           where agent_id = any(${agentIds}::uuid[]) order by server`;
  return rows.map((r) => ({
    agent_id: r.agent_id as string,
    server: r.server as string,
    tools: (r.tools as string[]) ?? [],
  }));
}

export async function scheduledTasksFor(agentId: string): Promise<ScheduledTask[]> {
  const rows = await sql()`select agent_id, name, schedule_text from scheduled_tasks
                           where agent_id = ${agentId} order by name`;
  return rows.map((r) => ({
    agent_id: r.agent_id as string,
    name: r.name as string,
    schedule_text: r.schedule_text as string,
  }));
}

export async function exceptionsFor(agentIds: string[]): Promise<ToolException[]> {
  if (!agentIds.length) return [];
  const rows =
    await sql()`select id, agent_id, tool_name, reason, granted_by, granted_at from exceptions
                           where agent_id = any(${agentIds}::uuid[]) order by granted_at`;
  return rows.map((r) => ({
    id: r.id as string,
    agent_id: r.agent_id as string,
    tool_name: r.tool_name as string,
    reason: r.reason as string,
    granted_by: r.granted_by as string,
    granted_at: iso(r.granted_at),
  }));
}

/** F12: append an exception. `grantedAt` is for the seed; otherwise the database clock is used. */
export async function insertException(
  e: Omit<ToolException, "id" | "granted_at">,
  grantedAt: Date | null = null,
): Promise<void> {
  await sql()`insert into exceptions (agent_id, tool_name, reason, granted_by, granted_at)
    values (${e.agent_id}, ${e.tool_name}, ${e.reason}, ${e.granted_by},
            coalesce(${grantedAt}::timestamptz, now()))`;
}

export async function latestInstructionReview(agentId: string): Promise<InstructionReview | null> {
  const rows =
    await sql()`select id, agent_id, instructions_hash, status, findings, model, reviewed_at
                           from instruction_reviews where agent_id = ${agentId}
                           order by created_at desc limit 1`;
  if (!rows.length) return null;
  const r = rows[0];
  return {
    id: r.id as string,
    agent_id: r.agent_id as string,
    instructions_hash: r.instructions_hash as string,
    status: r.status as InstructionReview["status"],
    findings: (r.findings as InstructionReview["findings"]) ?? [],
    model: (r.model as string | null) ?? null,
    reviewed_at: isoOrNull(r.reviewed_at),
  };
}

/** F28: the latest policy_settings row per control is the one in force. */
export async function currentPolicySettings(): Promise<Partial<Record<ControlId, PolicySetting>>> {
  const rows =
    await sql()`select distinct on (control_id) control_id, enabled, params, changed_by, changed_at
                           from policy_settings order by control_id, changed_at desc`;
  const out: Partial<Record<ControlId, PolicySetting>> = {};
  for (const r of rows) {
    out[r.control_id as ControlId] = {
      control_id: r.control_id as ControlId,
      enabled: Boolean(r.enabled),
      params: (r.params as PolicySetting["params"]) ?? {},
      changed_by: r.changed_by as string,
      changed_at: iso(r.changed_at),
    };
  }
  return out;
}

/** F28: appends a setting row; it becomes the one in force. The table is append-only (SC-P9). */
export async function insertPolicySetting(
  setting: Omit<PolicySetting, "changed_at">,
): Promise<PolicySetting> {
  const [row] =
    await sql()`insert into policy_settings (control_id, enabled, params, changed_by, changed_at)
    values (${setting.control_id}, ${setting.enabled}, ${sql().json(setting.params as never)},
      ${setting.changed_by}, clock_timestamp())
    returning control_id, enabled, params, changed_by, changed_at`;
  return {
    control_id: row.control_id as ControlId,
    enabled: Boolean(row.enabled),
    params: (row.params as PolicySetting["params"]) ?? {},
    changed_by: row.changed_by as string,
    changed_at: iso(row.changed_at),
  };
}

// ---------- Events ----------

function toRawEvent(r: Row): RawHookEvent {
  return {
    id: r.id as string,
    agent_id: r.agent_id as string,
    session_id: r.session_id as string,
    hook_event: r.hook_event as string,
    tool_name: (r.tool_name as string | null) ?? null,
    tool_use_id: (r.tool_use_id as string | null) ?? null,
    permission_mode: (r.permission_mode as string | null) ?? null,
    programs: (r.programs as string[] | null) ?? [],
    received_at: iso(r.received_at),
  };
}

export async function insertRawEvent(
  e: Omit<RawHookEvent, "id" | "received_at">,
  at: Date | null = null,
): Promise<RawHookEvent> {
  const [row] =
    await sql()`insert into raw_events (agent_id, session_id, hook_event, tool_name, tool_use_id, permission_mode,
      programs, received_at)
    values (${e.agent_id}, ${e.session_id}, ${e.hook_event}, ${e.tool_name}, ${e.tool_use_id}, ${e.permission_mode},
            ${e.programs}, coalesce(${at}::timestamptz, clock_timestamp()))
    returning id, agent_id, session_id, hook_event, tool_name, tool_use_id, permission_mode, programs, received_at`;
  return toRawEvent(row);
}

/** All raw hook events of one session, in arrival order. */
export async function sessionRawEvents(
  agentId: string,
  sessionId: string,
): Promise<RawHookEvent[]> {
  const rows =
    await sql()`select id, agent_id, session_id, hook_event, tool_name, tool_use_id, permission_mode, programs,
                             received_at
                           from raw_events where agent_id = ${agentId} and session_id = ${sessionId}
                           order by received_at, id`;
  return rows.map(toRawEvent);
}

function toEvent(r: Row): NormalizedEvent {
  return {
    id: r.id as string,
    agent_id: r.agent_id as string,
    session_id: r.session_id as string,
    type: r.type as NormalizedEventType,
    tool_name: (r.tool_name as string | null) ?? null,
    connector: (r.connector as string | null) ?? null,
    tool_class: (r.tool_class as ToolClass | null) ?? null,
    approval: (r.approval as Approval | null) ?? null,
    programs: (r.programs as string[] | null) ?? [],
    reported_by: r.reported_by as NormalizedEvent["reported_by"],
    occurred_at: iso(r.occurred_at),
  };
}

const EVENT_COLUMNS =
  "id, agent_id, session_id, type, tool_name, connector, tool_class, approval, programs, reported_by, occurred_at";

export async function insertEvent(
  e: Omit<NormalizedEvent, "id" | "occurred_at">,
  /** When it happened, if the source says so (generic adapter, seed); otherwise now. */
  at: Date | null = null,
): Promise<NormalizedEvent> {
  const rows = await sql().unsafe(
    `insert into events (agent_id, session_id, type, tool_name, connector, tool_class, approval, reported_by,
       occurred_at, programs)
     values ($1, $2, $3, $4, $5, $6, $7, $8, coalesce($9::timestamptz, clock_timestamp()), $10)
     returning ${EVENT_COLUMNS}`,
    [
      e.agent_id,
      e.session_id,
      e.type,
      e.tool_name,
      e.connector,
      e.tool_class,
      e.approval,
      e.reported_by,
      at,
      e.programs,
    ] as never[],
  );
  return toEvent(rows[0]);
}

/**
 * Several events in one statement, in order (generic adapter). Each keeps its own time, or gets the
 * database clock when it has none.
 */
export async function insertEvents(
  rows: { event: Omit<NormalizedEvent, "id" | "occurred_at">; at: Date | null }[],
): Promise<void> {
  if (!rows.length) return;
  const db = sql();
  const payload = rows.map(({ event, at }, ord) => ({
    ...event,
    at: at?.toISOString() ?? null,
    ord,
  }));
  await db`insert into events (agent_id, session_id, type, tool_name, connector, tool_class, approval,
      reported_by, occurred_at, programs)
    select x.agent_id, x.session_id, x.type, x.tool_name, x.connector, x.tool_class, x.approval,
      x.reported_by, coalesce(x.at, clock_timestamp()), coalesce(x.programs, '{}')
    from jsonb_to_recordset(${db.json(payload as never)}) as x(agent_id uuid, session_id text, type text,
      tool_name text, connector text, tool_class text, approval text, reported_by text, at timestamptz, ord int,
      programs text[])
    order by x.ord`;
}

/** All normalized events of one agent, oldest first (EvaluationContext.events). */
export async function eventsFor(agentId: string): Promise<NormalizedEvent[]> {
  const rows = await sql().unsafe(
    `select ${EVENT_COLUMNS} from events where agent_id = $1 order by occurred_at, id`,
    [agentId],
  );
  return rows.map(toEvent);
}

type UsageSummary = { tools: string[]; connectors: string[]; sessions: SessionUsage[] };

/**
 * What the inventory needs from every agent's events: the tools and connectors each agent ever ran,
 * and per session (with a start) when it started, whether it ended and which connectors it used.
 * Read from the summary tables a trigger keeps up to date on ingest (ADR 0030), so it no longer scans
 * every event (over 340,000 with the sample data). Before that migration runs, it falls back to
 * summarising `events` directly.
 */
export async function usageSummaries(agentIds: string[]): Promise<Map<string, UsageSummary>> {
  const out = new Map<string, UsageSummary>();
  if (!agentIds.length) return out;
  const entry = (id: string) => {
    let e = out.get(id);
    if (!e) out.set(id, (e = { tools: [], connectors: [], sessions: [] }));
    return e;
  };
  let tools: Row[];
  let sessions: Row[];
  try {
    [tools, sessions] = await Promise.all([
      sql().unsafe(
        `select agent_id,
           coalesce(array_agg(name order by name) filter (where kind = 'tool'), '{}') as tools,
           coalesce(array_agg(name order by name) filter (where kind = 'connector'), '{}') as connectors
         from agent_usage_actions where agent_id = any($1::uuid[]) and kind in ('tool', 'connector')
         group by agent_id`,
        [agentIds as never],
      ),
      sql().unsafe(
        `select agent_id, started_at as start, finished, connectors from agent_usage_sessions
         where agent_id = any($1::uuid[]) and started_at is not null`,
        [agentIds as never],
      ),
    ]);
  } catch (err) {
    if (!isMissingMigration(err)) throw err;
    [tools, sessions] = await usageFromEvents(agentIds);
  }
  for (const r of tools) {
    const e = entry(r.agent_id as string);
    e.tools = r.tools as string[];
    e.connectors = r.connectors as string[];
  }
  for (const r of sessions) {
    entry(r.agent_id as string).sessions.push({
      start: iso(r.start),
      finished: Boolean(r.finished),
      connectors: r.connectors as string[],
    });
  }
  return out;
}

/** The same summaries straight from `events` (before migration 20261122160000). Scans every event. */
async function usageFromEvents(agentIds: string[]): Promise<[Row[], Row[]]> {
  // Both scan the agents' events (every event, for the whole company), so the database bounds them.
  return Promise.all([
    heavyRead((tx) =>
      tx.unsafe(
        `select agent_id,
         coalesce(array_agg(distinct tool_name) filter (where tool_name is not null), '{}') as tools,
         coalesce(array_agg(distinct connector) filter (where connector is not null), '{}') as connectors
       from events where agent_id = any($1::uuid[]) and type = 'tool_run'
       group by agent_id`,
        [agentIds as never],
      ),
    ),
    heavyRead((tx) =>
      tx.unsafe(
        `select agent_id,
         min(occurred_at) filter (where type = 'session_start') as start,
         bool_or(type = 'session_end') as finished,
         coalesce(array_agg(distinct connector) filter (where type = 'tool_run' and connector is not null), '{}') as connectors
       from events where agent_id = any($1::uuid[])
       group by agent_id, session_id
       having bool_or(type = 'session_start')`,
        [agentIds as never],
      ),
    ),
  ]);
}

/** Tool runs, newest first. */
export async function toolRuns(agentId: string, limit: number): Promise<NormalizedEvent[]> {
  const rows = await sql().unsafe(
    `select ${EVENT_COLUMNS} from events where agent_id = $1 and type = 'tool_run'
     order by occurred_at desc, id desc limit $2`,
    [agentId, limit],
  );
  return rows.map(toEvent);
}

/** Distinct tools and connectors each agent actually ran. */
export async function usedTools(
  agentIds: string[],
): Promise<{ agent_id: string; tool_name: string; connector: string | null }[]> {
  if (!agentIds.length) return [];
  const rows = await sql()`select distinct agent_id, tool_name, connector from events
                           where agent_id = any(${agentIds}::uuid[]) and type = 'tool_run' and tool_name is not null`;
  return rows.map((r) => ({
    agent_id: r.agent_id as string,
    tool_name: r.tool_name as string,
    connector: (r.connector as string | null) ?? null,
  }));
}

// ---------- Evidence (append-only) ----------

function toEvidence(r: Row): EvidenceRecord {
  return {
    id: r.id as string,
    agent_id: r.agent_id as string,
    control_id: r.control_id as ControlId,
    status: r.status as PolicyStatus,
    reason: r.reason as string,
    fix_prompt: (r.fix_prompt as string | null) ?? null,
    event_ids: (r.event_ids as string[]) ?? [],
    sources: (r.sources as EvidenceSource[]) ?? [],
    window_start: isoOrNull(r.window_start),
    window_end: isoOrNull(r.window_end),
    policy_params: (r.policy_params as EvidenceRecord["policy_params"]) ?? {},
    evaluated_at: iso(r.evaluated_at),
    prev_hash: (r.prev_hash as string | null) ?? null,
    hash: (r.hash as string | null) ?? null,
  };
}

const EVIDENCE_COLUMNS = `id, agent_id, control_id, status, reason, fix_prompt, event_ids, sources, window_start,
  window_end, policy_params, evaluated_at, prev_hash, hash`;

/**
 * The current result: the latest evidence row per agent and control. The latest ids are picked from the
 * index alone (`evidence_latest`, migration 20261122160000), then only those rows are read: sorting
 * every evidence row with all its columns spilled to disk and took most of the inventory's time.
 */
export async function latestEvidence(agentIds: string[]): Promise<EvidenceRecord[]> {
  if (!agentIds.length) return [];
  const rows = await sql().unsafe(
    `select ${EVIDENCE_COLUMNS} from evidence where id in (
       select distinct on (agent_id, control_id) id from evidence
       where agent_id = any($1::uuid[])
       order by agent_id, control_id, evaluated_at desc, id desc)
     order by agent_id, control_id`,
    [agentIds as never],
  );
  return rows.map(toEvidence);
}

export async function evidenceHistory(agentId: string): Promise<EvidenceRecord[]> {
  const rows = await sql().unsafe(
    `select ${EVIDENCE_COLUMNS} from evidence where agent_id = $1 order by evaluated_at desc, id desc`,
    [agentId],
  );
  return rows.map(toEvidence);
}

export async function insertEvidence(
  agentId: string,
  rows: { result: PolicyResult; params: PolicySetting["params"] }[],
  /** The evaluation time the engine used, when it isn't now (seed replay). */
  evaluatedAt: Date | null = null,
): Promise<void> {
  if (!rows.length) return;
  const db = sql();
  // One statement for every changed control: one round trip on the hook's request path.
  const payload = rows.map(({ result, params }) => ({
    control_id: result.control_id,
    status: result.status,
    reason: result.reason,
    fix_prompt: result.fix_prompt,
    event_ids: result.event_ids,
    sources: result.sources,
    policy_params: params,
  }));
  await db`insert into evidence (agent_id, control_id, status, reason, fix_prompt, event_ids, sources,
      policy_params, evaluated_at)
    select ${agentId}::uuid, x.control_id, x.status, x.reason, x.fix_prompt, x.event_ids, x.sources,
      x.policy_params, coalesce(${evaluatedAt}::timestamptz, clock_timestamp())
    from jsonb_to_recordset(${db.json(payload as never)}) as x(control_id text, status text, reason text,
      fix_prompt text, event_ids uuid[], sources text[], policy_params jsonb)`;
}

// ---------- People and plugin folders (ADR 0016) ----------

function toPerson(r: Row): Person {
  return {
    id: r.id as string,
    name: r.name as string,
    team_label: r.team_label as string,
    created_at: iso(r.created_at),
  };
}

export async function insertPerson(
  name: string,
  teamLabel: string,
  tokenHash: string,
): Promise<Person> {
  const [r] = await sql()`insert into people (name, team_label, token_hash)
    values (${name}, ${teamLabel}, ${tokenHash}) returning id, name, team_label, created_at`;
  return toPerson(r);
}

export async function findPersonByTokenHash(tokenHash: string): Promise<Person | null> {
  const rows = await sql()`select id, name, team_label, created_at from people
    where token_hash = ${tokenHash}`;
  return rows.length ? toPerson(rows[0]) : null;
}

export async function findAgentForFolder(
  personId: string,
  folderKey: string,
): Promise<Agent | null> {
  const rows = await sql().unsafe(
    `select ${AGENT_COLUMNS} from agents where person_id = $1 and folder_key = $2`,
    [personId, folderKey],
  );
  return rows.length ? toAgent(rows[0]) : null;
}

/**
 * The agent for a folder the plugin reports from, created as `discovered` the first time: named after
 * the folder, owned by the person. Two hook events racing for a new folder end up with one agent.
 */
export async function ensureFolderAgent(
  person: Person,
  folderKey: string,
  folderName: string | null,
): Promise<Agent> {
  const existing = await findAgentForFolder(person.id, folderKey);
  if (existing) return existing;
  await sql().unsafe(
    `insert into agents (name, owner_name, team_label, show_in_demo, folder_name, platform, source,
       person_id, folder_key, discovered)
     values ($1, $2, $3, false, $4, 'claude_code', 'hooks', $5, $6, true)
     on conflict (person_id, folder_key) where person_id is not null and folder_key is not null
     do nothing`,
    [
      folderName ?? "Unnamed folder",
      person.name,
      person.team_label,
      folderName,
      person.id,
      folderKey,
    ],
  );
  return (await findAgentForFolder(person.id, folderKey))!;
}

// ---------- Configuration snapshots (ADR 0012) ----------

export async function insertConfigSnapshot(
  agentId: string,
  sessionId: string,
  files: ConfigSnapshot["files"],
  at: Date | null = null,
): Promise<void> {
  await sql()`insert into config_snapshots (agent_id, session_id, files, received_at)
    values (${agentId}, ${sessionId}, ${sql().json(files as never)},
            coalesce(${at}::timestamptz, clock_timestamp()))`;
}

/** Snapshots received since a time (the agent's last registration), oldest first. */
export async function configSnapshotsSince(
  agentId: string,
  since: string,
): Promise<ConfigSnapshot[]> {
  const rows = await sql()`select id, agent_id, session_id, files, received_at from config_snapshots
    where agent_id = ${agentId} and received_at >= ${since}::timestamptz
    order by received_at, id`;
  return rows.map((r) => ({
    id: r.id as string,
    agent_id: r.agent_id as string,
    session_id: r.session_id as string,
    files: (r.files as ConfigSnapshot["files"]) ?? {},
    received_at: iso(r.received_at),
  }));
}

/** When each agent last sent a configuration check, by agent id. */
export async function lastConfigCheck(agentIds: string[]): Promise<Map<string, string>> {
  if (!agentIds.length) return new Map();
  const rows = await sql()`select agent_id, max(received_at) as at from config_snapshots
    where agent_id = any(${agentIds}::uuid[]) group by agent_id`;
  return new Map(rows.map((r) => [r.agent_id as string, iso(r.at)]));
}

// ---------- Action levels (ADR 0011) ----------

/** The latest row per pattern, including "default" rows (an override that was removed). */
export async function actionLevelSettings(): Promise<ActionLevelSetting[]> {
  const rows = await sql()`select distinct on (pattern) pattern, level, changed_by, changed_at
    from action_levels order by pattern, changed_at desc, id desc`;
  return rows.map((r) => ({
    pattern: r.pattern as string,
    level: r.level as ActionLevelSetting["level"],
    changed_by: r.changed_by as string,
    changed_at: iso(r.changed_at),
  }));
}

/** The overrides in force, as the engine reads them. */
export function overridesFrom(settings: ActionLevelSetting[]): Record<string, ActionLevel> {
  const out: Record<string, ActionLevel> = {};
  for (const s of settings) if (s.level !== "default") out[s.pattern] = s.level;
  return out;
}

export async function insertActionLevel(
  setting: Omit<ActionLevelSetting, "changed_at">,
): Promise<ActionLevelSetting> {
  const [r] = await sql()`insert into action_levels (pattern, level, changed_by, changed_at)
    values (${setting.pattern}, ${setting.level}, ${setting.changed_by}, clock_timestamp())
    returning pattern, level, changed_by, changed_at`;
  return {
    pattern: r.pattern as string,
    level: r.level as ActionLevelSetting["level"],
    changed_by: r.changed_by as string,
    changed_at: iso(r.changed_at),
  };
}

// ---------- Risk levels (ADR 0027) ----------

/** The latest row per item, including "default" rows (a change that was undone). */
export async function riskLevelSettings(): Promise<RiskLevelSetting[]> {
  const rows = await sql()`select distinct on (item_key) item_key, level, changed_by, changed_at
    from risk_level_settings order by item_key, changed_at desc, id desc`;
  return rows.map((r) => ({
    item_key: r.item_key as string,
    level: r.level as string,
    changed_by: r.changed_by as string,
    changed_at: iso(r.changed_at),
  }));
}

export async function insertRiskLevelSetting(
  setting: Omit<RiskLevelSetting, "changed_at">,
): Promise<void> {
  await sql()`insert into risk_level_settings (item_key, level, changed_by, changed_at)
    values (${setting.item_key}, ${setting.level}, ${setting.changed_by}, clock_timestamp())`;
}

/**
 * Every action the agents registered or ran, with how many agents have it. Counted in the database:
 * one row per (action, agent) was tens of thousands of rows at 1,300 agents. What agents ran comes from
 * the usage summaries (ADR 0030), so this no longer scans every event; before that migration it does.
 */
export async function knownActions(
  agentIds: string[],
): Promise<{ name: string; agents: number }[]> {
  if (!agentIds.length) return [];
  let rows: Row[];
  try {
    rows = await sql()`
      select name, count(*)::int as agents from (
        select 'mcp__' || c.server || '__' || t as name, c.agent_id
          from agent_connectors c, unnest(c.tools) as t
          where c.agent_id = any(${agentIds}::uuid[])
        union
        select case when u.kind = 'program' then 'Bash:' || u.name else u.name end, u.agent_id
          from agent_usage_actions u
          where u.agent_id = any(${agentIds}::uuid[]) and u.kind in ('tool', 'program')
      ) actions group by name`;
  } catch (err) {
    if (!isMissingMigration(err)) throw err;
    rows = await heavyRead(
      (tx) => tx`
      select name, count(*)::int as agents from (
        select 'mcp__' || c.server || '__' || t as name, c.agent_id
          from agent_connectors c, unnest(c.tools) as t
          where c.agent_id = any(${agentIds}::uuid[])
        union
        select distinct e.tool_name as name, e.agent_id from events e
          where e.agent_id = any(${agentIds}::uuid[]) and e.type = 'tool_run' and e.tool_name is not null
        union
        select distinct 'Bash:' || p as name, e.agent_id from events e, unnest(e.programs) as p
          where e.agent_id = any(${agentIds}::uuid[]) and e.type = 'tool_run'
      ) actions group by name`,
    );
  }
  return rows.map((r) => ({ name: r.name as string, agents: r.agents as number }));
}

// ---------- Testing types (ADR 0010) ----------

export async function testingSettings(): Promise<Partial<Record<TestingType, TestingSetting>>> {
  const rows =
    await sql()`select distinct on (testing_type) testing_type, enabled, changed_by, changed_at
    from testing_settings order by testing_type, changed_at desc, id desc`;
  const out: Partial<Record<TestingType, TestingSetting>> = {};
  for (const r of rows) {
    out[r.testing_type as TestingType] = {
      testing_type: r.testing_type as TestingType,
      enabled: Boolean(r.enabled),
      changed_by: r.changed_by as string,
      changed_at: iso(r.changed_at),
    };
  }
  return out;
}

export async function insertTestingSetting(
  setting: Omit<TestingSetting, "changed_at">,
): Promise<TestingSetting> {
  const [r] =
    await sql()`insert into testing_settings (testing_type, enabled, changed_by, changed_at)
    values (${setting.testing_type}, ${setting.enabled}, ${setting.changed_by}, clock_timestamp())
    returning testing_type, enabled, changed_by, changed_at`;
  return {
    testing_type: r.testing_type as TestingType,
    enabled: Boolean(r.enabled),
    changed_by: r.changed_by as string,
    changed_at: iso(r.changed_at),
  };
}

/** The switches as the engine reads them: only types that are switched off need an entry. */
export function testingFrom(
  settings: Partial<Record<TestingType, TestingSetting>>,
): Partial<Record<TestingType, boolean>> {
  const out: Partial<Record<TestingType, boolean>> = {};
  for (const [type, s] of Object.entries(settings)) out[type as TestingType] = s.enabled;
  return out;
}

// ---------- F26 decisions and F33 requests (migration 20261122120000) ----------

/** Postgres "undefined table" / "undefined column": the migration hasn't run on this database yet. */
export function isMissingMigration(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === "42P01" || code === "42703";
}

export async function decommissionedBy(agentId: string): Promise<string | null> {
  const rows = await sql().unsafe(
    `select to_jsonb(agents) ->> 'decommissioned_by' as by from agents where id = $1`,
    [agentId],
  );
  return (rows[0]?.by as string | null) ?? null;
}

export type DecisionRow = { decision: string; decided_by: string; decided_at: string };

export async function decisionsFor(agentId: string): Promise<DecisionRow[]> {
  try {
    const rows = await sql()`select decision, decided_by, decided_at from agent_decisions
      where agent_id = ${agentId} order by decided_at desc limit 50`;
    return rows.map((r) => ({
      decision: r.decision as string,
      decided_by: r.decided_by as string,
      decided_at: iso(r.decided_at),
    }));
  } catch (err) {
    if (isMissingMigration(err)) return [];
    throw err;
  }
}

/**
 * Applies a governance decision to the agent and logs it, in one transaction. Approve and flag work
 * before the migration too (their columns exist since the first schema); only the log needs it.
 */
export async function applyDecision(
  agentId: string,
  decision: "approved" | "approval_revoked" | "flagged" | "unflagged" | "retired",
  by: string,
): Promise<void> {
  const change = async (tx: Sql) => {
    if (decision === "approved")
      await tx`update agents set approved_at = now(), approved_by = ${by}, flagged = false where id = ${agentId}`;
    else if (decision === "approval_revoked")
      await tx`update agents set approved_at = null, approved_by = null where id = ${agentId}`;
    else if (decision === "flagged")
      await tx`update agents set flagged = true where id = ${agentId}`;
    else if (decision === "unflagged")
      await tx`update agents set flagged = false where id = ${agentId}`;
    else
      await tx`update agents set decommissioned_at = now(), decommissioned_by = ${by} where id = ${agentId}`;
  };
  try {
    await sql().begin(async (tx) => {
      await change(tx as unknown as Sql);
      await tx`insert into agent_decisions (agent_id, decision, decided_by)
        values (${agentId}, ${decision}, ${by})`;
    });
  } catch (err) {
    // Before migration 20261122120000 there is no log table: approve and flag still work (their
    // columns are in the first schema, and approved_by records who). Retire needs the migration.
    if (!isMissingMigration(err) || decision === "retired") throw err;
    await change(sql());
  }
}

export type RequestRow = {
  id: string;
  agent_id: string;
  kind: "fix" | "retire";
  control_id: ControlId | null;
  requested_by: string;
  requested_at: string;
  withdrawn_at: string | null;
  withdrawn_by: string | null;
};

/** Every request, newest first, with its withdrawal if any. Throws isMissingMigration before the migration. */
export async function listRequests(agentIds: string[] | null): Promise<RequestRow[]> {
  const rows = await sql().unsafe(
    `select r.id, r.agent_id, r.kind, r.control_id, r.requested_by, r.requested_at,
       (select min(c.closed_at) from owner_request_closures c where c.request_id = r.id) as withdrawn_at,
       (select min(c.closed_by) from owner_request_closures c where c.request_id = r.id) as withdrawn_by
     from owner_requests r
     where $1::uuid[] is null or r.agent_id = any($1::uuid[])
     order by r.requested_at desc, r.id`,
    [agentIds as never],
  );
  return rows.map((r) => ({
    id: r.id as string,
    agent_id: r.agent_id as string,
    kind: r.kind as "fix" | "retire",
    control_id: (r.control_id as ControlId | null) ?? null,
    requested_by: r.requested_by as string,
    requested_at: iso(r.requested_at),
    withdrawn_at: isoOrNull(r.withdrawn_at),
    withdrawn_by: (r.withdrawn_by as string | null) ?? null,
  }));
}

export async function insertRequests(
  rows: { agent_id: string; kind: "fix" | "retire"; control_id: ControlId | null }[],
  by: string,
  at: Date | null = null,
): Promise<void> {
  if (!rows.length) return;
  const db = sql();
  await db`insert into owner_requests (agent_id, kind, control_id, requested_by, requested_at)
    select x.agent_id, x.kind, x.control_id, ${by}, coalesce(${at}::timestamptz, clock_timestamp())
    from jsonb_to_recordset(${db.json(rows as never)}) as x(agent_id uuid, kind text, control_id text)`;
}

export async function withdrawRequest(id: string, by: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const rows = await sql()`insert into owner_request_closures (request_id, agent_id, closed_by)
    select id, agent_id, ${by} from owner_requests where id = ${id}
    and not exists (select 1 from owner_request_closures where request_id = ${id})
    returning id`;
  return rows.length === 1;
}

export type ReplyRow = {
  request_id: string;
  replied_at: string;
  recorded_by: string;
  note: string | null;
};

/** ADR 0052: the latest recorded reply per request. Throws isMissingMigration before 20261122170000. */
export async function listReplies(requestIds: string[]): Promise<ReplyRow[]> {
  if (!requestIds.length) return [];
  const rows = await sql().unsafe(
    `select distinct on (request_id) request_id, replied_at, recorded_by, note
     from owner_request_replies
     where request_id = any($1::uuid[])
     order by request_id, replied_at desc, id`,
    [requestIds as never],
  );
  return rows.map((r) => ({
    request_id: r.request_id as string,
    replied_at: iso(r.replied_at),
    recorded_by: r.recorded_by as string,
    note: (r.note as string | null) ?? null,
  }));
}

/** ADR 0052: record that the owner replied. False if the request doesn't exist. */
export async function recordReply(id: string, by: string, note: string | null): Promise<boolean> {
  if (!isUuid(id)) return false;
  const rows =
    await sql()`insert into owner_request_replies (request_id, agent_id, recorded_by, note)
    select id, agent_id, ${by}, ${note} from owner_requests where id = ${id}
    returning id`;
  return rows.length === 1;
}

/** Retired agents (F26), for the Requests log: their requests show "Agent retired". */
export async function retiredAgents(includeFixtures: boolean): Promise<Agent[]> {
  try {
    const rows = await sql().unsafe(
      `select ${AGENT_COLUMNS} from agents
       where ($1 or source <> 'fixture') and decommissioned_at is not null`,
      [includeFixtures],
    );
    return rows.map(toAgent);
  } catch (err) {
    if (isMissingMigration(err)) return [];
    throw err;
  }
}

// ---------- Employee directory (ADR 0020, migration 20261122130000) ----------

type DirectorySource = DirectoryImportView["source"];

function toImport(r: Row): DirectoryImportView {
  return {
    id: r.id as string,
    source: r.source as DirectorySource,
    file_name: (r.file_name as string | null) ?? null,
    imported_by: r.imported_by as string,
    imported_at: iso(r.imported_at),
    people_count: Number(r.people_count),
  };
}

/** Stores a directory snapshot in one transaction. It is in force from now, for its source. */
export async function insertDirectoryImport(
  source: DirectorySource,
  fileName: string | null,
  by: string,
  people: DirectoryPersonView[],
): Promise<DirectoryImportView> {
  return sql().begin(async (tx) => {
    const [imp] =
      await tx`insert into directory_imports (source, file_name, imported_by, people_count)
      values (${source}, ${fileName}, ${by}, ${people.length})
      returning id, source, file_name, imported_by, imported_at, people_count`;
    const rows = people.map((p) => ({ ...p, name_key: nameKey(p.full_name) }));
    // Chunked so a large directory stays well under the bind-parameter and statement-size limits.
    for (let i = 0; i < rows.length; i += 2000) {
      await tx`insert into directory_people (import_id, full_name, name_key, email, chat_handle,
          department, team, manager_name, employment_status)
        select ${imp.id}, x.full_name, x.name_key, x.email, x.chat_handle, x.department, x.team,
          x.manager_name, x.employment_status
        from jsonb_to_recordset(${tx.json(rows.slice(i, i + 2000) as never)}) as x(full_name text,
          name_key text, email text, chat_handle text, department text, team text,
          manager_name text, employment_status text)`;
    }
    return toImport(imp);
  }) as Promise<DirectoryImportView>;
}

export type CurrentDirectory = { import: DirectoryImportView; people: DirectoryPersonView[] };

/**
 * The directory in force for each source: the latest import. Only the people `owners` could match
 * are loaded (by name, or by email for owners given as one), so a large directory stays cheap on
 * every dashboard poll. Empty before the migration has run, so every page works without it.
 */
export async function currentDirectories(
  sources: DirectorySource[],
  owners: string[],
): Promise<Partial<Record<DirectorySource, CurrentDirectory>>> {
  const keys = [...new Set(owners.map(nameKey))];
  const emails = [
    ...new Set(owners.filter((o) => o.includes("@")).map((o) => o.trim().toLowerCase())),
  ];
  try {
    const imports = await sql()`select distinct on (source) id, source, file_name, imported_by,
        imported_at, people_count
      from directory_imports where source = any(${sources})
      order by source, imported_at desc, id`;
    if (imports.length === 0) return {};
    const people = await sql()`select import_id, full_name, email, chat_handle, department, team,
        manager_name, employment_status
      from directory_people where import_id = any(${imports.map((i) => i.id as string)})
        and (name_key = any(${keys}) or email = any(${emails}))`;
    const out: Partial<Record<DirectorySource, CurrentDirectory>> = {};
    for (const i of imports) {
      out[i.source as DirectorySource] = {
        import: toImport(i),
        people: people
          .filter((p) => p.import_id === i.id)
          .map((p) => ({
            full_name: p.full_name as string,
            email: (p.email as string | null) ?? null,
            chat_handle: (p.chat_handle as string | null) ?? null,
            department: (p.department as string | null) ?? null,
            team: (p.team as string | null) ?? null,
            manager_name: (p.manager_name as string | null) ?? null,
            employment_status: p.employment_status as EmploymentStatus,
          })),
      };
    }
    return out;
  } catch (err) {
    if (isMissingMigration(err)) return {};
    throw err;
  }
}

/** False until migration 20261122130000 has run. */
export async function directoryAvailable(): Promise<boolean> {
  try {
    await sql()`select 1 from directory_imports limit 1`;
    return true;
  } catch (err) {
    if (isMissingMigration(err)) return false;
    throw err;
  }
}

// ---------- ADR 0029: confirmed EU AI Act levels (migration 20261122150000) ----------

export type AiActClassificationRow = {
  agent_id: string;
  level: AiActLevel;
  suggested_level: AiActLevel;
  reason: string;
  decided_by: string;
  decided_at: string;
};

function classificationRow(r: Record<string, unknown>): AiActClassificationRow {
  return {
    agent_id: r.agent_id as string,
    level: r.level as AiActLevel,
    suggested_level: r.suggested_level as AiActLevel,
    reason: r.reason as string,
    decided_by: r.decided_by as string,
    decided_at: iso(r.decided_at),
  };
}

/** The latest classification per agent. Empty before the migration has run. */
export async function latestAiActClassifications(
  ids: string[],
): Promise<Map<string, AiActClassificationRow>> {
  if (ids.length === 0) return new Map();
  try {
    const rows = await sql()`select distinct on (agent_id) agent_id, level, suggested_level, reason,
        decided_by, decided_at
      from ai_act_classifications where agent_id = any(${ids}::uuid[])
      order by agent_id, decided_at desc`;
    return new Map(rows.map((r) => [r.agent_id as string, classificationRow(r)]));
  } catch (err) {
    if (isMissingMigration(err)) return new Map();
    throw err;
  }
}

/** One agent's classifications, newest first. */
export async function aiActHistory(agentId: string): Promise<AiActClassificationRow[]> {
  try {
    const rows = await sql()`select agent_id, level, suggested_level, reason, decided_by, decided_at
      from ai_act_classifications where agent_id = ${agentId} order by decided_at desc limit 20`;
    return rows.map(classificationRow);
  } catch (err) {
    if (isMissingMigration(err)) return [];
    throw err;
  }
}

export async function insertAiActClassification(
  row: Omit<AiActClassificationRow, "decided_at">,
): Promise<void> {
  await sql()`insert into ai_act_classifications (agent_id, level, suggested_level, reason, decided_by)
    values (${row.agent_id}, ${row.level}, ${row.suggested_level}, ${row.reason}, ${row.decided_by})`;
}
