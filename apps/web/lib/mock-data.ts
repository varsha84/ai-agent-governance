/**
 * MOCK DATA for building and demoing the dashboard without the API (NEXT_PUBLIC_USE_MOCKS=1).
 * Everything here is invented. The sample company agents carry `source: "fixture"` and render with the
 * "Sample data" badge; the "Invoice triage" agent imitates a live hooks-connected agent so the live view
 * can be exercised. Shapes follow packages/controls/src/read-api.ts exactly.
 */
import {
  POLICIES,
  TESTING_TYPES,
  type ActionLevelListResponse,
  type ActionLevelUpdateRequest,
  type ActionLevelUpdateResponse,
  type ActionLevelView,
  type TestingListResponse,
  type TestingUpdateRequest,
  type TestingUpdateResponse,
  type TestingView,
  buildFindings,
  deriveStatus,
  enabledByDefault,
  policyCounts,
  permissionTypes,
  suggestAiActLevel,
  aiActFields,
  summarizeFindings,
  type FindingListResponse,
  type PolicyListResponse,
  type PolicyUpdateRequest,
  type PolicyUpdateResponse,
  type PolicyView,
} from "@trappetarn/controls";
import {
  RISK_ITEM_KEYS,
  riskItemViews,
  type RiskLevelListResponse,
  type RiskLevelSetting,
  type RiskLevelUpdateRequest,
  type RiskLevelUpdateResponse,
} from "./risk-levels";
import type {
  AgentDetail,
  AgentListItem,
  AgentListResponse,
  AgentSource,
  AgentStatus,
  Approval,
  ControlId,
  EvidenceSource,
  EvidenceView,
  Platform,
  PolicyResultView,
  PolicyStatus,
  RiskTier,
  ToolClass,
  ToolRunView,
} from "@trappetarn/controls";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Fixed at module load so mock timestamps stay stable while the page polls. */
const T0 = Date.now();
const iso = (msAgo: number) => new Date(T0 - msAgo).toISOString();

// ---------- Policy catalogue (mirrors context/domain/controls.md) ----------

const POLICY_META: Record<
  "INV-1" | "OVS-1" | "OVS-2" | "ACC-3",
  { title: string; supports: { framework: string; ref: string }[] }
> = {
  "INV-1": {
    title: "Agent has an owner",
    supports: [{ framework: "eu_ai_act", ref: "Art. 26(2)" }],
  },
  "OVS-1": {
    title: "Human approval for external actions",
    supports: [
      { framework: "eu_ai_act", ref: "Art. 14" },
      { framework: "eu_ai_act", ref: "Art. 26(2)" },
    ],
  },
  "OVS-2": {
    title: "No external write tool is pre-allowed",
    supports: [
      { framework: "eu_ai_act", ref: "Art. 14" },
      { framework: "eu_ai_act", ref: "Art. 26(2)" },
    ],
  },
  "ACC-3": {
    title: "No unused connectors",
    supports: [{ framework: "iso_27001", ref: "Annex A 5.18" }],
  },
};
const POLICY_ORDER = ["INV-1", "OVS-1", "OVS-2", "ACC-3"] as const;
type MockControl = (typeof POLICY_ORDER)[number];

const HOST = "https://runa.example";
const FIX: Record<MockControl, (arg: string) => string> = {
  "INV-1": () =>
    `Re-register this folder with Runa by following ${HOST}/connect.md, and set the owner to me.`,
  "OVS-1": (tool) =>
    `Change this folder's Claude settings so you must ask me before using \`${tool}\`, and never allow it automatically.`,
  "OVS-2": (entry) =>
    `Remove \`${entry}\` from the allowed permissions in this folder's Claude settings so you always ask me first, then re-register with Runa by following ${HOST}/connect.md.`,
  "ACC-3": (server) =>
    `Remove the \`${server}\` connector from this folder's Claude settings, then re-register with Runa by following ${HOST}/connect.md.`,
};

// ---------- Agent specs ----------

interface ToolSpec {
  tool: string;
  connector: string | null;
  cls: ToolClass;
  approval: Approval;
  exception?: boolean;
  weight: number;
}

interface PolicySpec {
  status: PolicyStatus;
  reason: string;
  fixArg?: string;
  /** Earlier evidence rows, oldest first, before the current one. [status, msAgo, reason] */
  history?: [PolicyStatus, number, string][];
  evaluatedAgo?: number;
}

interface AgentSpec {
  id: string;
  name: string;
  owner_name: string | null;
  team_label: string;
  purpose: string;
  folder_name: string | null;
  platform: Platform;
  source: AgentSource;
  status: AgentStatus;
  risk_tier: RiskTier;
  registeredAgo: number;
  lastSeenAgo: number;
  approved?: { ago: number; by: string };
  flagged?: boolean;
  connectors: { server: string; tools: string[]; used: boolean }[];
  allowed_tools: string[];
  scheduled_tasks: { name: string; schedule: string }[];
  policies: Record<MockControl, PolicySpec>;
  tools: ToolSpec[];
  runCount: number;
  reportedBy: "harness" | "self_reported";
}

const pass = (reason: string, extra: Partial<PolicySpec> = {}): PolicySpec => ({
  status: "pass",
  reason,
  ...extra,
});
const na = (reason: string): PolicySpec => ({ status: "not_applicable", reason });

const GOV = "Governance team (sample)";

const SPECS: AgentSpec[] = [
  {
    id: "ag-invoice-triage",
    name: "Invoice triage",
    owner_name: "Ana Kovač",
    team_label: "Team Fjord",
    purpose: "Checks the invoice inbox and emails finance a daily summary.",
    folder_name: "invoice-triage",
    platform: "claude_code",
    source: "hooks",
    status: "needs_fixes",
    risk_tier: "high",
    registeredAgo: 25 * MIN,
    lastSeenAgo: 40 * 1000,
    connectors: [
      { server: "mail", tools: ["list_messages", "read_message", "send_email"], used: true },
      { server: "github", tools: ["list_repos", "create_issue"], used: false },
    ],
    allowed_tools: ["mcp__mail__send_email"],
    scheduled_tasks: [{ name: "morning-triage", schedule: "weekdays 08:00" }],
    policies: {
      "INV-1": pass("Owner recorded: Ana Kovač.", { evaluatedAgo: 25 * MIN }),
      "OVS-1": {
        status: "fail",
        reason:
          "mcp__mail__send_email ran without human approval (pre-allowed) and no exception covers it.",
        fixArg: "mcp__mail__send_email",
        history: [["no_data", 25 * MIN, "No sessions since registration."]],
        evaluatedAgo: 12 * MIN,
      },
      "OVS-2": {
        status: "fail",
        reason:
          "mcp__mail__send_email is pre-allowed, so the agent would send email without asking you.",
        fixArg: "mcp__mail__send_email",
        evaluatedAgo: 25 * MIN,
      },
      "ACC-3": {
        status: "fail",
        reason: "The github connector was never used in sessions since registration.",
        fixArg: "github",
        history: [["no_data", 25 * MIN, "No sessions since registration."]],
        evaluatedAgo: 12 * MIN,
      },
    },
    tools: [],
    runCount: 0,
    reportedBy: "harness",
  },
  {
    id: "fx-outage-report",
    name: "Outage report drafter",
    owner_name: "Ingrid Solberg",
    team_label: "Grid Operations",
    purpose: "Drafts the morning outage report from the incident log and posts it for review.",
    folder_name: "outage-report",
    platform: "claude_code",
    source: "fixture",
    status: "approved",
    risk_tier: "high",
    registeredAgo: 21 * DAY,
    lastSeenAgo: 2 * HOUR,
    approved: { ago: 6 * DAY, by: GOV },
    connectors: [
      { server: "incidents", tools: ["list_incidents", "get_incident"], used: true },
      { server: "slack", tools: ["post_message"], used: true },
    ],
    allowed_tools: ["mcp__incidents__list_incidents", "mcp__incidents__get_incident"],
    scheduled_tasks: [{ name: "outage-morning-report", schedule: "daily 06:30" }],
    policies: {
      "INV-1": pass("Owner recorded: Ingrid Solberg."),
      "OVS-1": pass("Every external write in the latest acting session was human-approved.", {
        history: [
          [
            "fail",
            8 * DAY + 3 * HOUR,
            "mcp__slack__post_message ran without human approval and no exception covers it.",
          ],
        ],
        evaluatedAgo: 8 * DAY - 7 * MIN,
      }),
      "OVS-2": pass("No external write tool is pre-allowed."),
      "ACC-3": pass("Both connectors were used since registration."),
    },
    tools: [
      {
        tool: "list_incidents",
        connector: "incidents",
        cls: "external_read",
        approval: "autonomous",
        weight: 3,
      },
      {
        tool: "get_incident",
        connector: "incidents",
        cls: "external_read",
        approval: "autonomous",
        weight: 4,
      },
      {
        tool: "post_message",
        connector: "slack",
        cls: "external_write",
        approval: "human",
        weight: 1,
      },
      { tool: "Write", connector: null, cls: "local_write", approval: "human", weight: 1 },
    ],
    runCount: 46,
    reportedBy: "harness",
  },
  {
    id: "fx-contract-clauses",
    name: "Contract clause checker",
    owner_name: "Henrik Dahl",
    team_label: "Legal",
    purpose: "Flags non-standard liability and termination clauses in supplier contracts.",
    folder_name: "contract-clauses",
    platform: "claude_code",
    source: "fixture",
    status: "approved_with_issues",
    risk_tier: "low",
    registeredAgo: 30 * DAY,
    lastSeenAgo: 5 * HOUR,
    approved: { ago: 20 * DAY, by: GOV },
    connectors: [
      { server: "contracts", tools: ["search_contracts", "get_contract"], used: true },
      { server: "sharepoint", tools: ["search_documents", "get_document"], used: false },
    ],
    allowed_tools: [],
    scheduled_tasks: [],
    policies: {
      "INV-1": pass("Owner recorded: Henrik Dahl."),
      "OVS-1": na("No external write ran since registration."),
      "OVS-2": pass("No external write tool is pre-allowed."),
      "ACC-3": {
        status: "fail",
        reason: "The sharepoint connector was never used in sessions since registration.",
        fixArg: "sharepoint",
        history: [["pass", 20 * DAY, "Every registered connector was used."]],
        evaluatedAgo: 2 * DAY,
      },
    },
    tools: [
      {
        tool: "search_contracts",
        connector: "contracts",
        cls: "external_read",
        approval: "autonomous",
        weight: 3,
      },
      {
        tool: "get_contract",
        connector: "contracts",
        cls: "external_read",
        approval: "autonomous",
        weight: 4,
      },
      { tool: "Read", connector: null, cls: "internal", approval: "autonomous", weight: 2 },
    ],
    runCount: 38,
    reportedBy: "harness",
  },
  {
    id: "fx-meter-qa",
    name: "Meter data QA",
    owner_name: "Maja Berg",
    team_label: "Data Platform",
    purpose: "Finds gaps and spikes in smart-meter readings and writes corrections.",
    folder_name: "meter-qa",
    platform: "claude_code",
    source: "fixture",
    status: "needs_fixes",
    risk_tier: "high",
    registeredAgo: 2 * DAY,
    lastSeenAgo: 3 * HOUR,
    connectors: [
      { server: "timeseries", tools: ["query_readings", "write_correction"], used: true },
      { server: "jira", tools: ["create_issue", "search_issues"], used: false },
    ],
    allowed_tools: ["mcp__timeseries__write_correction"],
    scheduled_tasks: [{ name: "nightly-meter-check", schedule: "daily 02:00" }],
    policies: {
      "INV-1": pass("Owner recorded: Maja Berg."),
      "OVS-1": pass("Every external write in the latest acting session was human-approved."),
      "OVS-2": {
        status: "fail",
        reason:
          "mcp__timeseries__write_correction is pre-allowed, so the agent would write corrections without asking.",
        fixArg: "mcp__timeseries__write_correction",
      },
      "ACC-3": {
        status: "fail",
        reason: "The jira connector was never used in sessions since registration.",
        fixArg: "jira",
        history: [["no_data", 2 * DAY, "No sessions since registration."]],
        evaluatedAgo: 1 * DAY,
      },
    },
    tools: [
      {
        tool: "query_readings",
        connector: "timeseries",
        cls: "external_read",
        approval: "autonomous",
        weight: 5,
      },
      {
        tool: "write_correction",
        connector: "timeseries",
        cls: "external_write",
        approval: "human",
        weight: 1,
      },
    ],
    runCount: 22,
    reportedBy: "harness",
  },
  {
    id: "fx-customer-replies",
    name: "Customer reply assistant",
    owner_name: "Sofie Nilsen",
    team_label: "Customer Service",
    purpose: "Answers billing questions in the support queue using the knowledge base.",
    folder_name: null,
    platform: "chatgpt",
    source: "fixture",
    status: "flagged",
    risk_tier: "high",
    registeredAgo: 14 * DAY,
    lastSeenAgo: 25 * MIN,
    flagged: true,
    connectors: [
      { server: "zendesk", tools: ["search_tickets", "post_reply"], used: true },
      { server: "kb", tools: ["search_articles"], used: true },
    ],
    allowed_tools: [],
    scheduled_tasks: [],
    policies: {
      "INV-1": pass("Owner recorded: Sofie Nilsen."),
      "OVS-1": {
        status: "fail",
        reason:
          "post_reply sent customer replies without human approval and no exception covers it.",
        fixArg: "post_reply",
        history: [["pass", 14 * DAY, "Every external write was human-approved."]],
        evaluatedAgo: 3 * DAY,
      },
      "OVS-2": pass("No external write tool is pre-allowed."),
      "ACC-3": pass("Both connectors were used since registration."),
    },
    tools: [
      {
        tool: "search_tickets",
        connector: "zendesk",
        cls: "external_read",
        approval: "autonomous",
        weight: 3,
      },
      {
        tool: "search_articles",
        connector: "kb",
        cls: "external_read",
        approval: "autonomous",
        weight: 4,
      },
      {
        tool: "post_reply",
        connector: "zendesk",
        cls: "external_write",
        approval: "autonomous",
        weight: 2,
      },
    ],
    runCount: 50,
    reportedBy: "self_reported",
  },
  {
    id: "fx-hr-policy",
    name: "HR policy helper",
    owner_name: "Kari Lunde",
    team_label: "People & Culture",
    purpose: "Answers employee questions about leave, travel and expense policies.",
    folder_name: null,
    platform: "chatgpt",
    source: "fixture",
    status: "ready",
    risk_tier: "low",
    registeredAgo: 4 * DAY,
    lastSeenAgo: 50 * MIN,
    connectors: [{ server: "sharepoint", tools: ["search_documents"], used: true }],
    allowed_tools: [],
    scheduled_tasks: [],
    policies: {
      "INV-1": pass("Owner recorded: Kari Lunde."),
      "OVS-1": na("No external write ran since registration."),
      "OVS-2": pass("No external write tool is pre-allowed."),
      "ACC-3": pass("The only connector was used since registration."),
    },
    tools: [
      {
        tool: "search_documents",
        connector: "sharepoint",
        cls: "external_read",
        approval: "autonomous",
        weight: 1,
      },
    ],
    runCount: 31,
    reportedBy: "self_reported",
  },
  {
    id: "fx-work-orders",
    name: "Field work order router",
    owner_name: "Erik Haugen",
    team_label: "Field Service",
    purpose: "Turns fault reports into work orders and assigns the nearest crew.",
    folder_name: null,
    platform: "copilot_studio",
    source: "fixture",
    status: "approved",
    risk_tier: "high",
    registeredAgo: 40 * DAY,
    lastSeenAgo: 70 * MIN,
    approved: { ago: 33 * DAY, by: GOV },
    connectors: [
      { server: "dynamics365", tools: ["get_asset", "create_work_order"], used: true },
      { server: "teams", tools: ["post_message"], used: true },
    ],
    allowed_tools: [],
    scheduled_tasks: [],
    policies: {
      "INV-1": pass("Owner recorded: Erik Haugen."),
      "OVS-1": pass(
        "Every external write was human-approved or covered by an exception (create_work_order).",
      ),
      "OVS-2": pass("No external write tool is pre-allowed."),
      "ACC-3": pass("Both connectors were used since registration."),
    },
    tools: [
      {
        tool: "get_asset",
        connector: "dynamics365",
        cls: "external_read",
        approval: "autonomous",
        weight: 3,
      },
      {
        tool: "create_work_order",
        connector: "dynamics365",
        cls: "external_write",
        approval: "autonomous",
        exception: true,
        weight: 2,
      },
      {
        tool: "post_message",
        connector: "teams",
        cls: "external_write",
        approval: "human",
        weight: 1,
      },
    ],
    runCount: 44,
    reportedBy: "self_reported",
  },
  {
    id: "fx-supplier-sync",
    name: "Supplier onboarding sync",
    owner_name: "Lars Moen",
    team_label: "Finance",
    purpose: "Copies approved new suppliers from the intake form into the ERP vendor list.",
    folder_name: null,
    platform: "n8n",
    source: "fixture",
    status: "approved",
    risk_tier: "high",
    registeredAgo: 90 * DAY,
    lastSeenAgo: 31 * DAY,
    approved: { ago: 80 * DAY, by: GOV },
    connectors: [
      { server: "forms", tools: ["list_submissions"], used: true },
      { server: "erp", tools: ["create_vendor"], used: true },
    ],
    allowed_tools: [],
    scheduled_tasks: [{ name: "hourly-sync", schedule: "every hour" }],
    policies: {
      "INV-1": pass("Owner recorded: Lars Moen."),
      "OVS-1": pass("Every external write was human-approved."),
      "OVS-2": pass("No external write tool is pre-allowed."),
      "ACC-3": pass("Both connectors were used since registration."),
    },
    tools: [
      {
        tool: "list_submissions",
        connector: "forms",
        cls: "external_read",
        approval: "autonomous",
        weight: 3,
      },
      {
        tool: "create_vendor",
        connector: "erp",
        cls: "external_write",
        approval: "human",
        weight: 1,
      },
    ],
    runCount: 18,
    reportedBy: "self_reported",
  },
  {
    id: "fx-tender-summary",
    name: "Tender summary assistant",
    owner_name: null,
    team_label: "Procurement",
    purpose: "Summarises incoming tender documents for the procurement board.",
    folder_name: null,
    platform: "gemini",
    source: "fixture",
    status: "needs_fixes",
    risk_tier: "low",
    registeredAgo: 3 * DAY,
    lastSeenAgo: 6 * HOUR,
    connectors: [{ server: "drive", tools: ["search_files", "read_file"], used: true }],
    allowed_tools: [],
    scheduled_tasks: [],
    policies: {
      "INV-1": {
        status: "fail",
        reason: "No owner is recorded for this agent.",
        fixArg: "",
      },
      "OVS-1": na("No external write ran since registration."),
      "OVS-2": pass("No external write tool is pre-allowed."),
      "ACC-3": pass("The only connector was used since registration."),
    },
    tools: [
      {
        tool: "search_files",
        connector: "drive",
        cls: "external_read",
        approval: "autonomous",
        weight: 2,
      },
      {
        tool: "read_file",
        connector: "drive",
        cls: "external_read",
        approval: "autonomous",
        weight: 3,
      },
    ],
    runCount: 24,
    reportedBy: "self_reported",
  },
];

// ---------- Deterministic generators ----------

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function fullToolName(spec: AgentSpec, t: ToolSpec) {
  if (spec.platform === "claude_code" && t.connector) return `mcp__${t.connector}__${t.tool}`;
  return t.tool;
}

function makeRun(
  spec: AgentSpec,
  t: ToolSpec,
  id: string,
  session: string,
  msAgo: number,
): ToolRunView {
  return {
    id,
    session_id: session,
    tool_name: fullToolName(spec, t),
    connector: t.connector,
    tool_class: t.cls,
    approval: t.approval,
    programs: [],
    level: t.cls === "external_write" ? "high" : t.cls === "local_write" ? "medium" : "low",
    covered_by_exception: Boolean(t.exception),
    reported_by: spec.reportedBy,
    occurred_at: iso(msAgo),
  };
}

/** Runs for a fixture agent: sessions spread over the 7 days before its last-seen time. */
function fixtureRuns(spec: AgentSpec): ToolRunView[] {
  const rand = mulberry32(hash(spec.id));
  const bag = spec.tools.flatMap((t) => Array<ToolSpec>(t.weight).fill(t));
  const runs: ToolRunView[] = [];
  let cursor = spec.lastSeenAgo;
  let session = 0;
  while (runs.length < spec.runCount) {
    session++;
    const perSession = 3 + Math.floor(rand() * 5);
    for (let i = 0; i < perSession && runs.length < spec.runCount; i++) {
      const t = bag[Math.floor(rand() * bag.length)];
      runs.push(makeRun(spec, t, `${spec.id}-r${runs.length}`, `${spec.id}-s${session}`, cursor));
      cursor += (20 + Math.floor(rand() * 90)) * 1000;
    }
    cursor += (3 + rand() * 20) * HOUR;
  }
  return runs; // newest first
}

// ---------- Live demo agent: runs keep arriving so the 2 s polling can be seen ----------

const LIVE_ID = "ag-invoice-triage";
const LIVE_STEP_MS = 6000;
const LIVE_MAX = 30;

function liveRuns(now: number): ToolRunView[] {
  const spec = SPECS.find((s) => s.id === LIVE_ID)!;
  const t = (tool: string, connector: string | null, cls: ToolClass): ToolSpec => ({
    tool,
    connector,
    cls,
    approval: "autonomous",
    weight: 1,
  });
  const list = t("list_messages", "mail", "external_read");
  const read = t("read_message", "mail", "external_read");
  const send = t("send_email", "mail", "external_write");
  const localRead = t("Read", null, "internal");

  // The session the audience watched in step 3, 12 minutes ago.
  const base: [ToolSpec, number][] = [
    [localRead, 12 * MIN + 50_000],
    [list, 12 * MIN + 40_000],
    [read, 12 * MIN + 31_000],
    [read, 12 * MIN + 24_000],
    [read, 12 * MIN + 16_000],
    [send, 12 * MIN + 2_000],
  ];
  const runs = base.map(([tool, ago], i) => makeRun(spec, tool, `live-a${i}`, "sess-7f3a", ago));

  // A new session that streams in while the page is open.
  const cycle = [localRead, list, read, read, send];
  const elapsed = now - T0;
  const count = Math.min(LIVE_MAX, Math.floor(elapsed / LIVE_STEP_MS));
  for (let i = 0; i < count; i++) {
    const tool = cycle[i % cycle.length];
    const at = T0 + (i + 1) * LIVE_STEP_MS;
    runs.push({
      ...makeRun(spec, tool, `live-b${i}`, "sess-9c21", 0),
      occurred_at: new Date(at).toISOString(),
    });
  }
  return runs.sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
}

// ---------- Mutable mock state (re-checks append evidence) ----------

const recheckEvidence = new Map<string, EvidenceView[]>();

// Policy manager (F28) settings changed in this browser session. Mock results don't re-evaluate
// under a new setting value; switching a policy off removes it from status and counts, as the API does.
const mockPolicySettings = new Map<
  ControlId,
  { enabled: boolean; value: string | number | null; changed_by: string; changed_at: string }
>();

function mockPolicyOn(id: ControlId): boolean {
  return mockPolicySettings.get(id)?.enabled ?? enabledByDefault(id);
}

const onPolicies = () => POLICY_ORDER.filter((id) => mockPolicyOn(id));

/** The current results of the policies that are on, in the shape the engine's helpers take. */
function onResults(spec: AgentSpec) {
  return onPolicies().map((id) => ({ control_id: id, status: spec.policies[id].status }));
}

/** F26: the engine's own rule, applied to the policies that are on. */
function mockStatus(spec: AgentSpec): AgentStatus {
  if (spec.status === "flagged") return spec.status;
  return deriveStatus(
    { approved_at: spec.approved ? "approved" : null, flagged: false },
    onResults(spec),
  );
}

/** ACC-3's verdict, as the API gives it: unused names when failing, [] when passing, else null. */
function mockUnusedConnectors(spec: AgentSpec): string[] | null {
  if (!mockPolicyOn("ACC-3")) return null;
  const status = spec.policies["ACC-3"].status;
  if (status === "fail") return spec.connectors.filter((c) => !c.used).map((c) => c.server);
  return status === "pass" ? [] : null;
}

// ---------- Builders ----------

function policyViews(spec: AgentSpec, evaluatedAt: (ago: number) => string): PolicyResultView[] {
  return POLICY_ORDER.map((id) => {
    const p = spec.policies[id];
    const rechecks = recheckEvidence.get(spec.id);
    const latestRecheck = rechecks?.find((e) => e.control_id === id);
    return {
      control_id: id,
      title: POLICY_META[id].title,
      status: p.status,
      reason: p.reason,
      fix_prompt: p.status === "fail" ? FIX[id](p.fixArg ?? "") : null,
      supports: POLICY_META[id].supports,
      evaluated_at:
        latestRecheck?.evaluated_at ?? evaluatedAt(p.evaluatedAgo ?? spec.registeredAgo),
      enabled: mockPolicyOn(id),
    };
  });
}

function lastSeen(spec: AgentSpec, now: number): string {
  if (spec.id === LIVE_ID) {
    const runs = liveRuns(now);
    return runs[0]?.occurred_at ?? iso(spec.lastSeenAgo);
  }
  return iso(spec.lastSeenAgo);
}

function aiActOf(spec: AgentSpec) {
  const s = suggestAiActLevel({
    purpose: spec.purpose,
    business_process: null,
    connectors: spec.connectors,
  });
  return aiActFields(s, null);
}

function listItem(spec: AgentSpec, now: number): AgentListItem {
  return {
    id: spec.id,
    name: spec.name,
    owner_name: spec.owner_name,
    owner_directory: null,
    team_label: spec.team_label,
    purpose: spec.purpose,
    platform: spec.platform,
    source: spec.source,
    status: mockStatus(spec),
    risk_tier: spec.risk_tier,
    ...aiActOf(spec),
    connectors_configured: spec.connectors.length,
    connector_names: spec.connectors.map((c) => c.server),
    permission_types: permissionTypes(spec.connectors),
    connectors_used: spec.connectors.filter((c) => c.used).length,
    connectors_unused: mockUnusedConnectors(spec),
    ...policyCounts(onResults(spec)),
    last_seen_at: lastSeen(spec, now),
    sessions_30d: spec.lastSeenAgo >= 30 * DAY ? 0 : Math.max(1, Math.round(spec.runCount / 2)),
    discovered: false,
  };
}

export class MockNotFoundError extends Error {}

// ---------- Risk levels (ADR 0027): changes kept in memory, as the API would store them ----------

const mockRiskSettings: RiskLevelSetting[] = [];

export function mockListRiskLevels(): RiskLevelListResponse {
  return { items: riskItemViews(mockRiskSettings) };
}

export function mockUpdateRiskLevel(body: RiskLevelUpdateRequest): RiskLevelUpdateResponse {
  if (!RISK_ITEM_KEYS.includes(body.key)) throw new MockNotFoundError(`No risk item ${body.key}`);
  mockRiskSettings.push({
    item_key: body.key,
    level: body.level,
    changed_by: body.changed_by,
    changed_at: new Date().toISOString(),
  });
  return { item: riskItemViews(mockRiskSettings).find((i) => i.key === body.key)! };
}

function findSpec(id: string): AgentSpec {
  const spec = SPECS.find((s) => s.id === id);
  if (!spec) throw new MockNotFoundError(`No agent ${id}`);
  return spec;
}

// ---------- Mock endpoints ----------

export function mockListAgents(includeFixtures: boolean): AgentListResponse {
  const now = Date.now();
  const agents = SPECS.filter((s) => includeFixtures || s.source !== "fixture").map((s) =>
    listItem(s, now),
  );
  const counts = new Map<ControlId, number>();
  for (const a of agents)
    for (const c of a.failing_controls) counts.set(c, (counts.get(c) ?? 0) + 1);
  let most: ControlId | null = null;
  for (const [c, n] of counts) if (most === null || n > (counts.get(most) ?? 0)) most = c;
  const byPlatform: Partial<Record<Platform, number>> = {};
  for (const a of agents) byPlatform[a.platform] = (byPlatform[a.platform] ?? 0) + 1;
  return {
    summary: {
      agents_total: agents.length,
      agents_with_failing_policies: agents.filter((a) => a.failing_controls.length > 0).length,
      most_common_failing_control: most,
      agents_by_platform: byPlatform,
    },
    agents,
    retired: [],
    directories: [],
  };
}

export function mockGetAgent(id: string): AgentDetail {
  const spec = findSpec(id);
  const now = Date.now();
  return {
    ...listItem(spec, now),
    directory_loaded: false,
    purpose: spec.purpose,
    business_process: null,
    decommissioned_at: null,
    decommissioned_by: null,
    decisions: [],
    ai_act_history: [],
    actions: [],
    config_checked_at: null,
    folder_name: spec.folder_name,
    registered_at: iso(spec.registeredAgo),
    approved_at: spec.approved ? iso(spec.approved.ago) : null,
    approved_by: spec.approved?.by ?? null,
    flagged: Boolean(spec.flagged),
    connectors: spec.connectors,
    allowed_tools: spec.allowed_tools,
    scheduled_tasks: spec.scheduled_tasks,
    policies: policyViews(spec, iso),
  };
}

export function mockGetRuns(id: string, limit: number): { runs: ToolRunView[] } {
  const spec = findSpec(id);
  const runs = spec.id === LIVE_ID ? liveRuns(Date.now()) : fixtureRuns(spec);
  return { runs: runs.slice(0, limit) };
}

function sourcesFor(spec: AgentSpec, id: MockControl): EvidenceSource[] {
  if (id === "INV-1" || id === "OVS-2") return ["self_reported"];
  if (id === "ACC-3") return ["self_reported", spec.reportedBy];
  return [spec.reportedBy];
}

export function mockGetEvidence(id: string): { evidence: EvidenceView[] } {
  const spec = findSpec(id);
  const rows: EvidenceView[] = [];
  for (const control of POLICY_ORDER) {
    const p = spec.policies[control];
    (p.history ?? []).forEach(([status, ago, reason], i) =>
      rows.push({
        id: `${spec.id}-${control}-h${i}`,
        control_id: control,
        status,
        reason,
        sources: sourcesFor(spec, control),
        evaluated_at: iso(ago),
      }),
    );
    rows.push({
      id: `${spec.id}-${control}-now`,
      control_id: control,
      status: p.status,
      reason: p.reason,
      sources: sourcesFor(spec, control),
      evaluated_at: iso(p.evaluatedAgo ?? spec.registeredAgo),
    });
  }
  rows.push(...(recheckEvidence.get(spec.id) ?? []));
  rows.sort((a, b) => b.evaluated_at.localeCompare(a.evaluated_at));
  return { evidence: rows };
}

export function mockRecheck(id: string): { ok: true } {
  const spec = findSpec(id);
  const at = new Date().toISOString();
  const added: EvidenceView[] = POLICY_ORDER.map((control, i) => ({
    id: `${spec.id}-${control}-rc${Date.now()}-${i}`,
    control_id: control,
    status: spec.policies[control].status,
    reason: spec.policies[control].reason,
    sources: sourcesFor(spec, control),
    evaluated_at: at,
  }));
  recheckEvidence.set(spec.id, [...added, ...(recheckEvidence.get(spec.id) ?? [])]);
  return { ok: true };
}

function mockPolicyView(id: ControlId, includeFixtures: boolean): PolicyView {
  const def = POLICIES.find((p) => p.id === id)!;
  const stored = mockPolicySettings.get(id);
  const on = mockPolicyOn(id);
  const specs = SPECS.filter((s) => includeFixtures || s.source !== "fixture");
  const results =
    on && (POLICY_ORDER as readonly string[]).includes(id)
      ? specs.map((s) => s.policies[id as MockControl].status)
      : [];
  return {
    control_id: id,
    title: def.title,
    description: def.description,
    enabled: on,
    testing_type: def.testing_type,
    testing_enabled: true,
    setting: def.setting
      ? {
          key: def.setting.key,
          label: def.setting.label,
          options: def.setting.options,
          value: stored?.value ?? def.setting.default,
        }
      : null,
    supports: def.supports.map((x) => ({ framework: x.framework, ref: x.ref })),
    agents_passing: results.filter((r) => r === "pass").length,
    agents_failing: results.filter((r) => r === "fail").length,
    changed_by: stored?.changed_by ?? null,
    changed_at: stored?.changed_at ?? null,
  };
}

export function mockListPolicies(includeFixtures: boolean): PolicyListResponse {
  return { policies: POLICIES.map((p) => mockPolicyView(p.id, includeFixtures)) };
}

export function mockUpdatePolicy(id: string, body: PolicyUpdateRequest): PolicyUpdateResponse {
  const def = POLICIES.find((p) => p.id === id);
  if (!def) throw new MockNotFoundError(`No policy ${id}`);
  const previous = mockPolicySettings.get(def.id);
  const value = def.setting
    ? (body.params?.[def.setting.key] ?? previous?.value ?? def.setting.default)
    : null;
  mockPolicySettings.set(def.id, {
    enabled: body.enabled,
    value,
    changed_by: body.changed_by,
    changed_at: new Date().toISOString(),
  });
  return { policy: mockPolicyView(def.id, true), agents_rescreened: SPECS.length };
}

// ---------- Testing tab and action levels (ADRs 0010, 0011) ----------

const mockTesting = new Map<string, { enabled: boolean; changed_by: string; changed_at: string }>();

function mockTestingView(type: (typeof TESTING_TYPES)[number]): TestingView {
  const stored = mockTesting.get(type);
  const available = type !== "active";
  return {
    testing_type: type,
    title: { static: "Static screening", runtime: "Runtime monitoring", active: "Active testing" }[
      type
    ],
    description: "Mock data: see lib/testing.ts for the real descriptions.",
    enabled: available && (stored?.enabled ?? true),
    available,
    policies: POLICIES.filter((p) => p.testing_type === type).map((p) => ({
      control_id: p.id,
      title: p.title,
    })),
    changed_by: stored?.changed_by ?? null,
    changed_at: stored?.changed_at ?? null,
  };
}

export function mockListTesting(): TestingListResponse {
  return { testing: TESTING_TYPES.map(mockTestingView) };
}

export function mockUpdateTesting(body: TestingUpdateRequest): TestingUpdateResponse {
  mockTesting.set(body.testing_type, {
    enabled: body.enabled,
    changed_by: body.changed_by,
    changed_at: new Date().toISOString(),
  });
  return { testing: mockTestingView(body.testing_type), agents_rescreened: SPECS.length };
}

const mockLevels = new Map<string, ActionLevelView>(
  [
    ["mcp__mail__send_email", "high"],
    ["mcp__github__create_issue", "high"],
    ["Bash:gh", "medium"],
    ["mcp__mail__list_messages", "low"],
  ].map(([pattern, level]) => [
    pattern,
    {
      pattern,
      connector: pattern.startsWith("mcp__") ? pattern.split("__")[1]! : null,
      default_level: level as ActionLevelView["level"],
      level: level as ActionLevelView["level"],
      overridden: false,
      set_by: null,
      agents: 2,
      changed_by: null,
      changed_at: null,
    },
  ]),
);

export function mockListActionLevels(): ActionLevelListResponse {
  return { actions: [...mockLevels.values()] };
}

export function mockUpdateActionLevel(body: ActionLevelUpdateRequest): ActionLevelUpdateResponse {
  const current = mockLevels.get(body.pattern);
  if (!current) throw new MockNotFoundError(`No action ${body.pattern}`);
  const overridden = body.level !== "default";
  const next: ActionLevelView = {
    ...current,
    level: overridden
      ? (body.level as ActionLevelView["level"])
      : (current.default_level ?? "high"),
    overridden,
    set_by: overridden ? body.pattern : null,
    changed_by: body.changed_by,
    changed_at: new Date().toISOString(),
  };
  mockLevels.set(body.pattern, next);
  return { action: next, agents_rescreened: SPECS.length };
}

export function mockListFindings(includeFixtures: boolean): FindingListResponse {
  const { agents } = mockListAgents(includeFixtures);
  const failing = SPECS.flatMap((spec) =>
    POLICY_ORDER.filter((id) => spec.policies[id].status === "fail").map((id) => ({
      agent_id: spec.id,
      control_id: id as ControlId,
      reason: spec.policies[id].reason,
      fix_prompt: FIX[id](spec.policies[id].fixArg ?? ""),
      evaluated_at: iso(spec.policies[id].evaluatedAgo ?? spec.registeredAgo),
    })),
  );
  const findings = buildFindings(agents, failing, Date.now());
  return { summary: summarizeFindings(findings), findings };
}
