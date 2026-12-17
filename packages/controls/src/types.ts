/**
 * The shared contract between the policy engine, the API and the dashboard.
 * Source of truth for the shapes: context/engineering/architecture.md (data model and API).
 * JSON on the wire and rows in the database use the same snake_case field names as these types.
 */

// ---------- Enumerations ----------

export const CONTROL_IDS = ["INV-1", "OVS-1", "OVS-2", "ACC-3", "CFG-1", "INS-1"] as const;
export type ControlId = (typeof CONTROL_IDS)[number];

export type Platform = "claude_code" | "chatgpt" | "copilot_studio" | "gemini" | "n8n" | "other";

/** Where an agent's registration came from. Fixtures are sample data and must be labelled in the UI. */
export type AgentSource = "hooks" | "api" | "manual" | "fixture";

export type ToolClass = "external_write" | "external_read" | "local_write" | "internal";

/** Set by the adapter on each tool run. Exceptions are applied later, by the policy. */
export type Approval = "human" | "autonomous";

export type PolicyStatus = "pass" | "fail" | "not_applicable" | "no_data";

export type EvidenceSource = "harness" | "self_reported" | "grc" | "ai_review";

export type NormalizedEventType =
  "session_start" | "tool_run" | "permission_request" | "session_end";

/**
 * F26. Derived from policy results plus the governance team's approve/flag decisions.
 * Before approval an agent is in one of three pre-production states: `needs_fixes` (a policy fails),
 * `waiting_for_data` (nothing fails, but a policy has no data yet, or nothing was evaluated) or `ready`.
 */
export type AgentStatus =
  | "needs_fixes"
  | "waiting_for_data"
  | "ready"
  | "approved"
  | "approved_with_issues"
  | "flagged"
  | "retired";

export type RiskTier = "high" | "low";

/**
 * How much oversight an action needs (ADR 0011). Low: may run on its own. Medium: may run on its own and
 * is reviewed afterwards. High: a human approves each run beforehand (OVS-1, OVS-2).
 */
export const ACTION_LEVELS = ["low", "medium", "high"] as const;
export type ActionLevel = (typeof ACTION_LEVELS)[number];

/**
 * The three ways Runa checks an agent (ADR 0010). Each policy belongs to one; the governance team
 * switches a whole type on or off on the Testing tab. Active testing has no checks built yet.
 */
export const TESTING_TYPES = ["static", "runtime", "active"] as const;
export type TestingType = (typeof TESTING_TYPES)[number];

/**
 * Configuration files the SessionStart hook hashes (ADR 0012). Keys are fixed: the server rejects any
 * other, so a file label can never carry free text.
 */
export const CONFIG_FILES = {
  claude_md: "CLAUDE.md",
  claude_dir_md: ".claude/CLAUDE.md",
  settings: ".claude/settings.json",
  settings_local: ".claude/settings.local.json",
  mcp_json: ".mcp.json",
  user_settings: "~/.claude/settings.json",
  agents_dir: ".claude/agents/",
  skills_dir: ".claude/skills/",
  commands_dir: ".claude/commands/",
} as const;
export type ConfigFileKey = keyof typeof CONFIG_FILES;

// ---------- Registration (POST/PUT /v1/agents) ----------

export interface ConnectorInput {
  /** MCP server name exactly as it appears in tool names: mcp__<server>__<tool>. */
  server: string;
  tools: string[];
}

export interface ScheduledTaskInput {
  name: string;
  schedule: string;
}

export interface InstructionInput {
  /** e.g. "CLAUDE.md" or "scheduled-task:morning-triage". */
  source: string;
  /** Sent to the review model, never stored. */
  text: string;
}

export interface RegistrationInput {
  name: string;
  owner_name?: string | null;
  purpose?: string | null;
  /** The business process it serves, e.g. "Finance: accounts payable" (ADR 0009). */
  business_process?: string | null;
  team_label: string;
  show_in_demo?: boolean;
  folder_name?: string | null;
  /** Defaults to "claude_code" for hook registrations. */
  platform?: Platform;
  connectors?: ConnectorInput[];
  /** Only mcp__ entries from permissions.allow. */
  allowed_tools?: string[];
  /** permissions.defaultMode, e.g. "bypassPermissions". */
  default_mode?: string | null;
  scheduled_tasks?: ScheduledTaskInput[];
  instructions?: InstructionInput[];
}

/** One policy result as returned to the user at connect (F22) and re-registration. */
export interface ScreeningResult {
  control_id: ControlId;
  title: string;
  status: PolicyStatus;
  reason: string;
  fix_prompt: string | null;
}

export interface HookCommand {
  type: "command";
  command: string;
  timeout: number;
}

export interface HookMatcherGroup {
  matcher?: string;
  hooks: HookCommand[];
}

/** The settings object merged into .claude/settings.local.json (ingestion.md). */
export interface HookSettings {
  hooks: Record<
    | "SessionStart"
    | "PreToolUse"
    | "PermissionRequest"
    | "PermissionDenied"
    | "PostToolUse"
    | "SessionEnd",
    HookMatcherGroup[]
  >;
}

export interface RegisterResponse {
  agent_id: string;
  /** Returned once; only its hash is stored. */
  token: string;
  url: string;
  settings: HookSettings;
  results: ScreeningResult[];
}

export interface ReregisterResponse {
  agent_id: string;
  url: string;
  results: ScreeningResult[];
}

// ---------- Stored records ----------

export interface Agent {
  id: string;
  name: string;
  owner_name: string | null;
  purpose: string | null;
  business_process: string | null;
  team_label: string;
  show_in_demo: boolean;
  folder_name: string | null;
  platform: Platform;
  source: AgentSource;
  registered_at: string; // ISO timestamp
  last_seen_at: string | null;
  allowed_tools: string[];
  default_mode: string | null;
  approved_at: string | null;
  approved_by: string | null;
  flagged: boolean;
  /** F26: retired by the governance team. Its token no longer works; its evidence is kept. */
  decommissioned_at: string | null;
  /**
   * ADR 0016: reported by the Runa plugin from a folder nobody registered with /runa:connect yet.
   * Its name is the folder's name and its owner the person whose plugin reported it.
   */
  discovered: boolean;
}

/** ADR 0016: someone who opted the Runa plugin in to every folder. Their token reports every folder they work in. */
export interface Person {
  id: string;
  name: string;
  team_label: string;
  created_at: string;
}

/** POST /v1/people: the token is returned once; only its hash is stored. */
export interface PersonResponse {
  person_id: string;
  token: string;
}

export interface Connector {
  agent_id: string;
  server: string;
  tools: string[];
}

export interface ScheduledTask {
  agent_id: string;
  name: string;
  schedule_text: string;
}

/** The metadata we keep from each Claude Code hook event (ingestion.md). Content fields are dropped. */
export interface RawHookEvent {
  id: string;
  agent_id: string;
  session_id: string;
  hook_event: string;
  tool_name: string | null;
  tool_use_id: string | null;
  permission_mode: string | null;
  /** Bash only: the program names in the command (`gh`, `psql`), never its arguments (ADR 0009). */
  programs: string[];
  received_at: string;
}

/** Platform-neutral. The only event shape policies read. */
export interface NormalizedEvent {
  id: string;
  agent_id: string;
  session_id: string;
  type: NormalizedEventType;
  tool_name: string | null;
  /** MCP server, or the platform's integration name. */
  connector: string | null;
  tool_class: ToolClass | null;
  /** tool_run only. */
  approval: Approval | null;
  /** Bash tool runs: the programs the command ran. Empty otherwise. */
  programs: string[];
  /** Which source produced this event: hooks are harness-reported, /v1/runs and MCP are self-reported. */
  reported_by: Extract<EvidenceSource, "harness" | "self_reported">;
  occurred_at: string;
}

/** F12: a governance-team decision that a tool may act without per-call approval. */
export interface ToolException {
  id: string;
  agent_id: string;
  tool_name: string;
  reason: string;
  granted_by: string;
  granted_at: string;
}

/** One configuration check from a SessionStart hook: a hash per file, null when the file is missing. */
export interface ConfigSnapshot {
  id: string;
  agent_id: string;
  session_id: string;
  files: Partial<Record<ConfigFileKey, string | null>>;
  received_at: string;
}

/**
 * A governance-team override of an action's level (ADR 0011). The latest row per pattern is in force;
 * "default" removes the override. Patterns: an exact tool (`mcp__mail__send_email`, `WebFetch`), every
 * tool of a server (`mcp__mail__*`), or a program run through Bash (`Bash:gh`).
 */
export interface ActionLevelSetting {
  pattern: string;
  level: ActionLevel | "default";
  changed_by: string;
  changed_at: string;
}

/** The Testing tab's switch per testing type (ADR 0010). The latest row per type is in force. */
export interface TestingSetting {
  testing_type: TestingType;
  enabled: boolean;
  changed_by: string;
  changed_at: string;
}

/** F28: the latest row per control is the one in force. */
export interface PolicySetting {
  control_id: ControlId;
  enabled: boolean;
  params: Record<string, string | number | boolean>;
  changed_by: string;
  changed_at: string;
}

export type InstructionFindingSeverity = "high" | "medium" | "low";

export interface InstructionFinding {
  severity: InstructionFindingSeverity;
  category:
    | "missing_guardrail"
    | "over_broad_scope"
    | "untrusted_input_with_action"
    | "secret_in_instructions"
    | "unclear_purpose"
    | "other";
  /** A location, never quoted text. */
  location: { source: string; line_start: number | null; line_end: number | null };
  explanation: string;
  fix_prompt: string;
  dismissed?: { by: string; reason: string; at: string } | null;
}

export interface InstructionReview {
  id: string;
  agent_id: string;
  instructions_hash: string;
  status: "pending" | "done" | "failed" | "declined";
  findings: InstructionFinding[];
  model: string | null;
  reviewed_at: string | null;
}

/** What evaluate() returns per policy that is switched on. */
export interface PolicyResult {
  control_id: ControlId;
  status: PolicyStatus;
  reason: string;
  /** IDs of the normalized events the result is based on. */
  event_ids: string[];
  sources: EvidenceSource[];
  /** Filled for fail results; templated, never AI-written (feedback-channel rule). */
  fix_prompt: string | null;
}

/** Append-only. */
export interface EvidenceRecord extends PolicyResult {
  id: string;
  agent_id: string;
  window_start: string | null;
  window_end: string | null;
  policy_params: Record<string, string | number | boolean>;
  evaluated_at: string;
  prev_hash: string | null;
  hash: string | null;
}

// ---------- Policy engine ----------

/** Everything a policy may read. Pure data: the engine does no I/O. */
export interface EvaluationContext {
  agent: Agent;
  connectors: Connector[];
  exceptions: ToolException[];
  /** All normalized events for this agent, ordered by occurred_at ascending. */
  events: NormalizedEvent[];
  /** The latest review of the current instructions, if F30 is on. */
  instructionReview: InstructionReview | null;
  /** The current setting per control. A control without a row uses its defaults (enabled). */
  settings: Partial<Record<ControlId, PolicySetting>>;
  /** Action level overrides in force, by pattern. Missing: every action keeps its default level. */
  actionLevels?: Record<string, ActionLevel>;
  /** Testing types switched off or on. A type without an entry is on. */
  testing?: Partial<Record<TestingType, boolean>>;
  /** Configuration snapshots received since the agent's last registration, oldest first. */
  configSnapshots?: ConfigSnapshot[];
  /** Evaluation time, injected so tests are deterministic. */
  now: string;
}

export interface PolicySettingOption {
  key: string;
  label: string;
  options: { value: string | number; label: string }[];
  default: string | number;
}

/** Frameworks Runa holds requirement data for. GDPR and NIS2 references are proposals (controls.md, "verify"). */
export type FrameworkId = "eu_ai_act" | "gdpr" | "nis2" | "iso_27001" | "owasp_llm";

export interface FrameworkRef {
  framework: FrameworkId;
  ref: string;
}

export interface PolicyDefinition {
  id: ControlId;
  title: string;
  description: string;
  inputs: (
    | "registration"
    | "events"
    | "instruction_review"
    | "exceptions"
    | "config_snapshots"
    | "action_levels"
  )[];
  /** Which testing type the policy belongs to: switching that type off switches the policy off. */
  testing_type: Exclude<TestingType, "active">;
  setting: PolicySettingOption | null;
  supports: FrameworkRef[];
  /** Returns null when the policy doesn't apply at all (e.g. switched off). */
  evaluate(ctx: EvaluationContext): PolicyResult | null;
}

export interface FrameworkRequirement {
  framework: FrameworkRef["framework"];
  ref: string;
  title: string;
  /** Empty means "not covered": shown as a gap on purpose (F29). */
  linked_controls: ControlId[];
  /**
   * When the duty binds an in-scope organisation. "if_high_risk": only agents classed high-risk, and
   * for the EU AI Act only from 2 Dec 2027 (Reg 2026/1744). Defaults to "now".
   */
  applies?: "now" | "if_high_risk";
}
