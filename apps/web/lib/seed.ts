/**
 * The sample company (F9): registers the agents in fixtures/sample-company/agents.json with
 * `source = fixture` and replays their activity through the real ingest code and policy engine.
 * Evidence comes out of the engine; nothing here writes evidence directly (architecture.md, "Fixtures").
 *
 * History is replayed in time order with backdated timestamps, so the evidence log reads like the
 * agent's real past ("failed 8 days ago, passed the next day"). Times are relative to `now`.
 */
import postgres from "postgres";
import type { Agent, Approval, Platform, ToolClass } from "@trappetarn/controls";
import type { GenericEvent } from "./generic-adapter";
import { ingestGenericEvents, ingestHookEvent } from "./ingest";
import {
  insertAgent,
  insertException,
  replaceRegistration,
  setFixtureGovernance,
} from "./repository";
import { sql } from "./db";
import { screenAgent } from "./screening";
import { generateToken, hashToken } from "./tokens";
import { validateRegistration, type ValidRegistration } from "./validation";

// ---------- Dataset format ----------

interface Step {
  tool: string;
  approval: Approval;
  /** Generic adapter only: the platform's integration name and the tool's class. */
  connector?: string;
  class?: ToolClass;
  /** How many times the step runs: [min, max], inclusive. Default once. */
  repeat?: [number, number];
}

interface FixtureAgent {
  key: string;
  adapter: "claude_code" | "generic";
  registration: Record<string, unknown> & { platform: Platform };
  registered_days_ago: number;
  approved?: { days_ago: number; by?: string };
  flagged?: boolean;
  exceptions?: { tool_name: string; reason: string; days_ago: number; granted_by?: string }[];
  reregister?: { days_ago: number; changes: Record<string, unknown> };
  activity: {
    from_days_ago: number;
    until_days_ago?: number;
    sessions_per_day: [number, number];
    /** Only every N days (e.g. 7 = weekly), on a day fixed per agent. Default every day. */
    every_days?: number;
    hour_utc?: number;
    routine: Step[];
    /** Replaces the routine for the first session on that day. */
    on_days_ago?: Record<string, Step[]>;
    /** From that day on (inclusive), this routine replaces the default one. */
    from_day_on?: { days_ago: number; routine: Step[] };
  };
}

export interface SampleDataset {
  company: string;
  governance_team: string;
  agents: FixtureAgent[];
}

// ---------- Deterministic randomness ----------

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function prng(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  return { next, int };
}

// ---------- Timeline ----------

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

interface PlannedSession {
  start: Date;
  steps: Step[];
}

function utcMidnight(t: number): number {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** Sessions in time order, all after `notBefore` and before `now`. */
export function planSessions(fx: FixtureAgent, now: Date, notBefore: Date): PlannedSession[] {
  const rand = prng(hashString(fx.key));
  const a = fx.activity;
  const out: PlannedSession[] = [];
  const offset = a.every_days ? hashString(fx.key) % a.every_days : 0;
  for (let d = a.from_days_ago; d >= (a.until_days_ago ?? 0); d--) {
    if (a.every_days && d % a.every_days !== offset) continue;
    const midnight = utcMidnight(now.getTime() - d * DAY);
    const count = rand.int(a.sessions_per_day[0], a.sessions_per_day[1]);
    const starts: number[] = [];
    for (let k = 0; k < count; k++) {
      const hour = a.hour_utc ?? 7 + rand.next() * 10;
      // A scheduled agent's later sessions that day are reruns, an hour apart.
      starts.push(midnight + (hour + (a.hour_utc === undefined ? 0 : k)) * 60 * MIN);
    }
    starts.sort((x, y) => x - y);
    starts.forEach((start, k) => {
      if (start <= notBefore.getTime() || start >= now.getTime() - 15 * MIN) return;
      const special = k === 0 ? a.on_days_ago?.[String(d)] : undefined;
      const switched = a.from_day_on && d <= a.from_day_on.days_ago ? a.from_day_on.routine : null;
      out.push({ start: new Date(start), steps: special ?? switched ?? a.routine });
    });
  }
  return out;
}

function expandSteps(steps: Step[], rand: ReturnType<typeof prng>): Step[] {
  return steps.flatMap((s) => {
    const [min, max] = s.repeat ?? [1, 1];
    return Array.from({ length: rand.int(min, max) }, () => s);
  });
}

// ---------- Replay ----------

function registrationFor(
  fx: FixtureAgent,
  changes: Record<string, unknown> = {},
): ValidRegistration {
  const v = validateRegistration({ show_in_demo: true, ...fx.registration, ...changes });
  if (!v.ok) throw new Error(`Sample agent ${fx.key}: ${v.error}`);
  return v.value;
}

async function replayClaudeCodeSession(
  agent: Agent,
  session: PlannedSession,
  sessionId: string,
  rand: ReturnType<typeof prng>,
): Promise<void> {
  let t = session.start.getTime();
  const tick = (min: number, max: number) => new Date((t += rand.int(min, max) * 1000));
  const cwd = `/Users/sample/${agent.folder_name ?? "agent"}`;
  const send = (
    hook: string,
    extra: { tool_name?: string; tool_use_id?: string } = {},
    screen = false,
  ) =>
    ingestHookEvent(
      agent,
      {
        hook_event_name: hook,
        session_id: sessionId,
        tool_name: extra.tool_name ?? null,
        tool_use_id: extra.tool_use_id ?? null,
        permission_mode: "default",
        folder_name: cwd.split("/").at(-1) ?? null,
        programs: [],
      },
      { at: tick(5, 40), screen },
    );

  await send("SessionStart");
  let n = 0;
  for (const step of expandSteps(session.steps, rand)) {
    const id = `${sessionId}-t${++n}`;
    await send("PreToolUse", { tool_name: step.tool, tool_use_id: id });
    if (step.approval === "human") await send("PermissionRequest", { tool_name: step.tool });
    await send("PostToolUse", { tool_name: step.tool, tool_use_id: id });
  }
  await send("SessionEnd", {}, true);
}

async function replayGenericSession(
  agent: Agent,
  session: PlannedSession,
  sessionId: string,
  rand: ReturnType<typeof prng>,
): Promise<void> {
  let t = session.start.getTime();
  const tick = () => new Date((t += rand.int(10, 90) * 1000));
  const base = {
    session_id: sessionId,
    tool_name: null,
    connector: null,
    tool_class: null,
    approval: null,
  };
  const events: GenericEvent[] = [{ ...base, type: "session_start", occurred_at: tick() }];
  for (const step of expandSteps(session.steps, rand)) {
    if (!step.class) throw new Error(`Generic step ${step.tool} needs a class`);
    events.push({
      ...base,
      type: "tool_run",
      tool_name: step.tool,
      connector: step.connector ?? null,
      tool_class: step.class,
      approval: step.approval,
      occurred_at: tick(),
    });
  }
  const end = tick();
  events.push({ ...base, type: "session_end", occurred_at: end });
  await ingestGenericEvents(agent, events, { at: end });
}

export interface SeededAgent {
  key: string;
  id: string;
  name: string;
  platform: Platform;
  sessions: number;
}

async function seedAgent(
  fx: FixtureAgent,
  dataset: SampleDataset,
  now: Date,
): Promise<SeededAgent> {
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  const rand = prng(hashString(`${fx.key}:steps`));
  const registeredAt = ago(fx.registered_days_ago);

  let agent = await insertAgent(
    registrationFor(fx),
    "fixture",
    // Sample agents get a token nobody holds: they can never send live events.
    hashToken(generateToken()),
    registeredAt,
  );
  await screenAgent(agent, false, registeredAt);

  for (const x of fx.exceptions ?? []) {
    await insertException(
      {
        agent_id: agent.id,
        tool_name: x.tool_name,
        reason: x.reason,
        granted_by: x.granted_by ?? dataset.governance_team,
      },
      ago(x.days_ago),
    );
  }

  const reregisterAt = fx.reregister ? ago(fx.reregister.days_ago) : null;
  const sessions = planSessions(fx, now, registeredAt);
  let n = 0;
  let reregistered = false;
  for (const session of sessions) {
    if (reregisterAt && !reregistered && session.start > reregisterAt) {
      agent = await replaceRegistration(
        agent.id,
        registrationFor(fx, fx.reregister!.changes),
        reregisterAt,
      );
      await screenAgent(agent, false, reregisterAt);
      reregistered = true;
      // ACC-3 only counts sessions that start after (re-)registration.
      if (session.start.getTime() < reregisterAt.getTime() + 10 * MIN) continue;
    }
    const sessionId = `sample-${fx.key}-${String(++n).padStart(3, "0")}`;
    if (fx.adapter === "claude_code")
      await replayClaudeCodeSession(agent, session, sessionId, rand);
    else await replayGenericSession(agent, session, sessionId, rand);
  }
  if (reregisterAt && !reregistered) {
    agent = await replaceRegistration(
      agent.id,
      registrationFor(fx, fx.reregister!.changes),
      reregisterAt,
    );
    await screenAgent(agent, false, reregisterAt);
  }

  if (fx.approved || fx.flagged) {
    await setFixtureGovernance(agent.id, {
      approved_at: fx.approved ? ago(fx.approved.days_ago) : null,
      approved_by: fx.approved ? (fx.approved.by ?? dataset.governance_team) : null,
      flagged: Boolean(fx.flagged),
    });
  }
  return { key: fx.key, id: agent.id, name: agent.name, platform: agent.platform, sessions: n };
}

export async function fixtureAgentCount(): Promise<number> {
  const [row] = await sql()`select count(*)::int as n from agents where source = 'fixture'`;
  return row!.n as number;
}

/** Seeds every sample agent. Refuses if sample agents already exist (run reset-demo first). */
export async function seedSampleCompany(options: {
  now?: Date;
  dataset?: SampleDataset;
  datasets?: SampleDataset[];
}): Promise<SeededAgent[]> {
  const now = options.now ?? new Date();
  // Datasets come from lib/seed-files (disk) or a bundled import; this module never reads files.
  const datasets = options.datasets ?? [options.dataset!];
  if (!datasets[0]) throw new Error("No dataset given");
  const existing = await fixtureAgentCount();
  if (existing > 0) {
    throw new Error(
      `${existing} sample agents already exist. Run \`pnpm reset-demo\` to remove them first.`,
    );
  }
  const seeded: SeededAgent[] = [];
  for (const dataset of datasets) {
    seeded.push(...(await Promise.all(dataset.agents.map((fx) => seedAgent(fx, dataset, now)))));
  }
  return seeded;
}

/**
 * Seeds sample agents that aren't loaded yet (matched by name among sample agents), in small chunks, and
 * stops starting new chunks once `budgetMs` has passed, so one web request stays inside its time limit.
 * Call again until `remaining` is 0. Used by the dashboard's "Load sample agents" button.
 */
export async function seedMissingSampleAgents(
  datasets: SampleDataset[],
  options: {
    now?: Date;
    budgetMs?: number;
    chunk?: number;
    /**
     * Load only share `part` of `parts` (by position in the datasets), so several rounds can run
     * side by side without ever picking the same agent. Counts are for that share only.
     */
    partition?: { part: number; parts: number };
  } = {},
): Promise<{ seeded: number; alreadyLoaded: number; remaining: number }> {
  const started = Date.now();
  const budget = options.budgetMs ?? 150_000;
  const chunk = options.chunk ?? 10;
  const rows = await sql()`select name from agents where source = 'fixture'`;
  const loaded = new Set(rows.map((r) => r.name as string));
  const { part, parts } = options.partition ?? { part: 0, parts: 1 };
  const mine = datasets
    .flatMap((dataset) => dataset.agents.map((fx) => ({ fx, dataset })))
    .filter((_, i) => i % parts === part);
  const todo = mine.filter(({ fx }) => !loaded.has(fx.registration.name as string));
  const total = mine.length;
  const now = options.now ?? new Date();
  let seeded = 0;
  // At least one chunk per call, so every call makes progress.
  while (seeded < todo.length && (seeded === 0 || Date.now() - started < budget)) {
    const batch = todo.slice(seeded, seeded + chunk);
    await Promise.all(batch.map(({ fx, dataset }) => seedAgent(fx, dataset, now)));
    seeded += batch.length;
  }
  return { seeded, alreadyLoaded: total - todo.length, remaining: todo.length - seeded };
}

// ---------- Reset (owner role) ----------

/**
 * Tables whose rows hang off an agent, found from the database's own foreign keys so a new table can't be
 * forgotten (config_snapshots once was, and the reset then failed). Children of children come first.
 */
async function childTables(db: postgres.TransactionSql): Promise<string[]> {
  const rows = await db`
    with recursive refs(tbl, depth) as (
      select c.conrelid::regclass::text, 1 from pg_constraint c
      where c.contype = 'f' and c.confrelid = 'agents'::regclass
      union
      select c.conrelid::regclass::text, r.depth + 1 from pg_constraint c
      join refs r on c.confrelid = r.tbl::regclass
      where c.contype = 'f' and r.depth < 5
    )
    select tbl, max(depth) as depth from refs group by tbl order by max(depth) desc, tbl`;
  return rows.map((r) => r.tbl as string);
}

export interface ResetPlan {
  sampleAgents: number;
  demoTeamAgents: { name: string; team_label: string; source: string }[];
  keptAgents: number;
}

/**
 * Deletes every sample agent and the agents of the given demo team labels, with all their rows. Other
 * agents are never touched. Uses the owner role, because the app role can't delete append-only rows,
 * and refuses unless DEMO_RESET_ALLOWED=1.
 */
export async function deleteDemoAgents(
  ownerUrl: string,
  teamLabels: string[],
  { dryRun = false }: { dryRun?: boolean } = {},
): Promise<ResetPlan> {
  if (process.env.DEMO_RESET_ALLOWED !== "1") {
    throw new Error(
      "Refusing to reset: set DEMO_RESET_ALLOWED=1 for the database you mean to reset.",
    );
  }
  const owner = postgres(ownerUrl, {
    max: 1,
    prepare: false,
    onnotice: () => {},
  });
  try {
    const doomed = await owner`select id, name, team_label, source from agents
      where source = 'fixture' or team_label = any(${teamLabels}::text[]) order by name`;
    const [kept] = await owner`select count(*)::int as n from agents
      where source <> 'fixture' and not (team_label = any(${teamLabels}::text[]))`;
    const plan: ResetPlan = {
      sampleAgents: doomed.filter((a) => a.source === "fixture").length,
      demoTeamAgents: doomed
        .filter((a) => a.source !== "fixture")
        .map((a) => ({ name: a.name, team_label: a.team_label, source: a.source })),
      keptAgents: kept!.n as number,
    };
    if (dryRun) return plan;
    const ids = doomed.map((a) => a.id as string);
    await owner.begin(async (tx) => {
      for (const table of await childTables(tx)) {
        await tx.unsafe(`delete from ${table} where agent_id = any($1::uuid[])`, [ids as never]);
      }
      await tx`delete from agents where id = any(${ids}::uuid[])`;
    });
    return plan;
  } finally {
    await owner.end({ timeout: 5 });
  }
}
