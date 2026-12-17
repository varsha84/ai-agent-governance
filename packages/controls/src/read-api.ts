/**
 * Response shapes of the dashboard read API (architecture.md, "Dashboard endpoints").
 * Workstream B serves these; workstream C renders them. Change them only in this file.
 */
import type {
  ActionLevel,
  AgentSource,
  AgentStatus,
  Approval,
  ControlId,
  EvidenceSource,
  Platform,
  PolicyStatus,
  RiskTier,
  TestingType,
  ToolClass,
} from "./types";
import type { AiActLevel } from "./ai-act-level";
import type { PermissionType } from "./classify";

export interface PolicyResultView {
  control_id: ControlId;
  title: string;
  status: PolicyStatus;
  reason: string;
  fix_prompt: string | null;
  supports: { framework: string; ref: string }[];
  evaluated_at: string | null;
  /** False when the governance team switched the policy off (F28): shown as "Off", not counted. */
  enabled: boolean;
}

/** GET /v1/agents → { summary, agents: AgentListItem[] } */
export interface AgentListItem {
  id: string;
  name: string;
  owner_name: string | null;
  team_label: string;
  /** What the agent is for, as declared at connect. Null when none was given. */
  purpose: string | null;
  platform: Platform;
  source: AgentSource;
  status: AgentStatus;
  risk_tier: RiskTier;
  /**
   * The agent's EU AI Act level: the one a person confirmed (ADR 0029), or else the one Runa suggests
   * from purpose and tools (ADR 0028). Never a legal classification on its own.
   */
  ai_act_level: AiActLevel;
  /** Runa's suggestion, whatever a person decided. */
  ai_act_suggested: AiActLevel;
  /** What set Runa's suggestion, in one line. */
  ai_act_basis: string;
  /** The latest decision by a person, or null while the level is only suggested. */
  ai_act_confirmed: AiActConfirmation | null;
  /** True when Runa's suggestion changed since the person decided (purpose drift, Art 25(1)(c)). */
  ai_act_review: boolean;
  connectors_configured: number;
  /** The configured connectors' server names, e.g. `["outlook", "sap"]` (Overview, tools section). */
  connector_names: string[];
  /** What the configured connectors let the agent do, from permissionTypes() (Overview). */
  permission_types: PermissionType[];
  /** Registered connectors with at least one tool run, ever (activity). */
  connectors_used: number;
  /**
   * ACC-3's verdict, from the same rule as the policy: the unused connectors' names, [] when all were
   * used, null when ACC-3 has no verdict (switched off, no connectors, or no finished session yet).
   */
  connectors_unused: string[] | null;
  /** Counts over the policies that are on, from policyCounts(). Not-applicable ones are not in the total. */
  policies_passing: number;
  policies_total: number;
  /** Policies with no data yet: they neither pass nor fail. */
  policies_waiting: number;
  failing_controls: ControlId[];
  last_seen_at: string | null;
  /** Sessions started in the last 30 days (how often the agent runs; Lifecycle tab). */
  sessions_30d: number;
  /** ADR 0016: found by the Runa plugin, not registered with /runa:connect yet. */
  discovered: boolean;
  /**
   * ADR 0020: the owner as the employee directory knows them. Null when no directory is loaded for
   * this agent's source, the agent has no owner, or the owner name matches nobody ("Not matched").
   */
  owner_directory: DirectoryPersonView | null;
}

// ---------- ADR 0017 / 0020: employee directory ----------

export type EmploymentStatus = "active" | "left";

/** One person from the employee directory. Only the fields Runa uses are kept. */
export interface DirectoryPersonView {
  full_name: string;
  email: string | null;
  chat_handle: string | null;
  department: string | null;
  team: string | null;
  manager_name: string | null;
  employment_status: EmploymentStatus;
}

/** A directory snapshot. `fixture` is the sample company's made-up directory (SAMPLE DATA). */
export interface DirectoryImportView {
  id: string;
  source: "upload" | "fixture";
  file_name: string | null;
  imported_by: string;
  imported_at: string;
  people_count: number;
}

/** GET /v1/directory?include_fixtures=… */
export interface DirectoryResponse {
  /** False until migration 20261122130000 has run: nothing can be imported yet. */
  available: boolean;
  /** The directory in force for each source: your upload, and the sample one. */
  imports: DirectoryImportView[];
  /** Agent owners (on live agents, and sample ones when included) with no directory match. */
  unmatched_owners: { owner_name: string; agents: number; source: "upload" | "fixture" }[];
  owners_matched: number;
}

/** POST /v1/directory: a CSV file's text. Replaces the uploaded directory. */
export interface DirectoryImportRequest {
  csv: string;
  file_name?: string;
  imported_by: string;
}

export interface DirectoryImportResult {
  import: DirectoryImportView;
  /** Rows left out, with the reason (e.g. "Row 7: no name"). At most 20 listed. */
  skipped: string[];
  skipped_count: number;
}

export interface InventorySummary {
  agents_total: number;
  agents_with_failing_policies: number;
  most_common_failing_control: ControlId | null;
  agents_by_platform: Partial<Record<Platform, number>>;
}

export interface AgentListResponse {
  summary: InventorySummary;
  agents: AgentListItem[];
  /** ADR 0021: retired agents, kept out of every count but listed so their evidence stays findable. */
  retired: RetiredAgentView[];
  /** ADR 0020: the directories in force (none until one is imported). */
  directories: DirectoryImportView[];
}

export interface RetiredAgentView {
  id: string;
  name: string;
  owner_name: string | null;
  team_label: string;
  platform: Platform;
  source: AgentSource;
  decommissioned_at: string;
}

/**
 * One action an agent can take or took (ADR 0011): a registered connector tool, a built-in tool it
 * used, or a program it ran through Bash (`Bash:gh`). The share of autonomous runs is its "agency".
 */
export interface ActionView {
  name: string;
  connector: string | null;
  level: ActionLevel;
  /** "governance" when the governance team set the level, "default" otherwise. */
  level_set_by: "default" | "governance";
  /** True when the agent registered this tool (it can perform it), false when only seen in use. */
  configured: boolean;
  runs: number;
  autonomous_runs: number;
  human_runs: number;
}

/** GET /v1/agents/{id} */
export interface AgentDetail extends AgentListItem {
  /** ADR 0020: whether a directory is loaded for this agent's source, so a null owner_directory reads as "Not matched". */
  directory_loaded: boolean;
  business_process: string | null;
  actions: ActionView[];
  /** When the SessionStart hook last sent a configuration check (ADR 0012), or null if never. */
  config_checked_at: string | null;
  folder_name: string | null;
  registered_at: string;
  approved_at: string | null;
  approved_by: string | null;
  flagged: boolean;
  connectors: { server: string; tools: string[]; used: boolean }[];
  allowed_tools: string[];
  scheduled_tasks: { name: string; schedule: string }[];
  policies: PolicyResultView[];
  decommissioned_at: string | null;
  decommissioned_by: string | null;
  /** F26: approvals, flags and retirement, newest first. Empty before migration 20261122120000. */
  decisions: DecisionView[];
  /** ADR 0029: every confirmed or changed AI Act level, newest first. */
  ai_act_history: AiActConfirmation[];
}

/** ADR 0029: a person's decision on an agent's EU AI Act level. */
export interface AiActConfirmation {
  level: AiActLevel;
  /** What Runa suggested at the time. */
  suggested_level: AiActLevel;
  reason: string;
  decided_by: string;
  decided_at: string;
}

/** POST /v1/agents/{id}/ai-act-level. A reason is required when the level differs from Runa's suggestion. */
export interface AiActClassificationRequest {
  level: AiActLevel;
  reason?: string;
  decided_by: string;
}

export type Decision = "approved" | "approval_revoked" | "flagged" | "unflagged" | "retired";

export interface DecisionView {
  decision: Decision;
  decided_by: string;
  decided_at: string;
}

/** POST /v1/agents/{id}/decision */
export interface DecisionRequest {
  decision: "approve" | "revoke_approval" | "flag" | "unflag" | "retire";
  decided_by: string;
}

/** GET /v1/agents/{id}/runs?limit=50 → { runs: ToolRunView[] } (newest first) */
export interface ToolRunView {
  id: string;
  session_id: string;
  tool_name: string;
  connector: string | null;
  tool_class: ToolClass;
  approval: Approval;
  /** Bash runs: the programs the command ran (never its arguments). */
  programs: string[];
  level: ActionLevel;
  covered_by_exception: boolean;
  reported_by: Extract<EvidenceSource, "harness" | "self_reported">;
  occurred_at: string;
}

/** GET /v1/agents/{id}/evidence → { evidence: EvidenceView[] } (newest first) */
export interface EvidenceView {
  id: string;
  control_id: ControlId;
  status: PolicyStatus;
  reason: string;
  sources: EvidenceSource[];
  evaluated_at: string;
}

/** One policy as the Policy manager shows it (F28). */
export interface PolicyView {
  control_id: ControlId;
  title: string;
  description: string;
  /** The policy's own switch. It only runs when its testing type is on too. */
  enabled: boolean;
  /** ADR 0010: the testing type it belongs to, and whether that type is switched on (Testing tab). */
  testing_type: "static" | "runtime";
  testing_enabled: boolean;
  /** The policy's one setting and its current value, or null for on/off-only policies. */
  setting: {
    key: string;
    label: string;
    options: { value: string | number; label: string }[];
    value: string | number;
  } | null;
  supports: { framework: string; ref: string }[];
  /** Agents whose current result for this policy passes / fails. Zero while it is off. */
  agents_passing: number;
  agents_failing: number;
  /** Who last changed it, or null if it has never been changed (defaults). */
  changed_by: string | null;
  changed_at: string | null;
}

/** GET /v1/policies?include_fixtures=true|false */
export interface PolicyListResponse {
  policies: PolicyView[];
}

/** PUT /v1/policies/{control_id} */
export interface PolicyUpdateRequest {
  enabled: boolean;
  /** The setting's value, keyed by `setting.key`. Omit for on/off-only policies. */
  params?: Record<string, string | number>;
  changed_by: string;
}

export interface PolicyUpdateResponse {
  policy: PolicyView;
  /** Every agent is re-screened under the new setting. */
  agents_rescreened: number;
}

/** One action as the Policy manager's "Action levels" panel shows it (ADR 0011). */
export interface ActionLevelView {
  /** A tool name, `mcp__<server>__*` or `Bash:<program>`. */
  pattern: string;
  connector: string | null;
  /** The level with no override; null for a server-wide pattern. */
  default_level: ActionLevel | null;
  level: ActionLevel;
  /** True when the governance team set a level for exactly this pattern. */
  overridden: boolean;
  /** The pattern whose override sets the level (itself, or a server-wide one), or null for the default. */
  set_by: string | null;
  /** Agents that registered or used it. */
  agents: number;
  changed_by: string | null;
  changed_at: string | null;
}

/** GET /v1/action-levels?include_fixtures=… */
export interface ActionLevelListResponse {
  actions: ActionLevelView[];
}

/** PUT /v1/action-levels: "default" removes the override. */
export interface ActionLevelUpdateRequest {
  pattern: string;
  level: ActionLevel | "default";
  changed_by: string;
}

export interface ActionLevelUpdateResponse {
  action: ActionLevelView;
  agents_rescreened: number;
}

/** One testing type as the Testing tab shows it (ADR 0010). */
export interface TestingView {
  testing_type: TestingType;
  title: string;
  description: string;
  enabled: boolean;
  /** False for active testing: nothing is built yet, so it can't be switched on. */
  available: boolean;
  policies: { control_id: ControlId; title: string }[];
  changed_by: string | null;
  changed_at: string | null;
}

/** GET /v1/testing */
export interface TestingListResponse {
  testing: TestingView[];
}

/** PUT /v1/testing */
export interface TestingUpdateRequest {
  testing_type: TestingType;
  enabled: boolean;
  changed_by: string;
}

export interface TestingUpdateResponse {
  testing: TestingView;
  agents_rescreened: number;
}

/** Security issues tab (ADR 0008): one row per thing the InfoSec team needs to act on. */
export type FindingSeverity = "critical" | "high" | "medium" | "low";
/** A failing policy, or an agent state: flagged by governance, or idle with access still granted. */
export type FindingKind = ControlId | "flagged" | "idle";

export interface FindingView {
  /** Stable per agent and kind: `${agent_id}:${kind}`. */
  id: string;
  kind: FindingKind;
  severity: FindingSeverity;
  title: string;
  /** What exactly is wrong, from the policy result. */
  reason: string;
  /** What InfoSec should do. */
  action: string;
  /** For failing policies: the prompt the owner pastes into Claude to fix it. */
  fix_prompt: string | null;
  /** When the result was last evaluated (policies) or the agent was last seen (idle). */
  detected_at: string | null;
  agent: Pick<
    AgentListItem,
    | "id"
    | "name"
    | "owner_name"
    | "team_label"
    | "platform"
    | "source"
    | "risk_tier"
    | "ai_act_level"
    | "ai_act_confirmed"
  >;
  /** F33: the open request to the owner about this finding, if one was sent. */
  request: { id: string; requested_by: string; requested_at: string } | null;
}

/** GET /v1/findings?include_fixtures=true|false */
export interface FindingListResponse {
  summary: Record<FindingSeverity, number>;
  findings: FindingView[];
}

// ---------- F33: requests to owners ----------

export type RequestKind = "fix" | "retire";
/** open: waiting for the owner. resolved: the policy passes again. retired: the agent was retired. */
export type RequestStatus = "open" | "resolved" | "retired" | "withdrawn";

export interface OwnerRequestView {
  id: string;
  kind: RequestKind;
  /** The policy a fix request is about; null for retire requests. */
  control_id: ControlId | null;
  /** What the owner is asked to do, in one line. */
  title: string;
  requested_by: string;
  requested_at: string;
  status: RequestStatus;
  closed_at: string | null;
  /** Who withdrew it; null for requests closed by a fix or a retirement. */
  closed_by: string | null;
  /** How the owner hears about it: in Claude Code at their next session, or a message you send. */
  channel: "claude_code" | "message";
  /** The message to send the owner (email or chat), ready to copy. */
  message: string;
  agent: Pick<AgentListItem, "id" | "name" | "owner_name" | "team_label" | "platform" | "source">;
  /** ADR 0020: the owner from the employee directory, so the message can go straight to them. */
  owner_directory: DirectoryPersonView | null;
  /** How critical the fix is: the severity of the finding it is about (ADR 0052). */
  severity: FindingSeverity;
  /** ADR 0052: when the governance team recorded the owner's reply. Null until they reply. */
  replied_at: string | null;
  /** Who recorded the reply. */
  replied_by: string | null;
  /** What the owner said, in a line, if the person recording it wrote it down. */
  reply_note: string | null;
}

/** GET /v1/requests?include_fixtures=true|false */
export interface RequestListResponse {
  /** False until migration 20261122120000 has run: requests can't be stored yet. */
  available: boolean;
  requests: OwnerRequestView[];
  /** Findings no one has asked the owner about yet. */
  not_asked: FindingView[];
}

/** POST /v1/requests: one finding (`finding_id` from FindingView.id), or every finding not asked about. */
/** POST /v1/requests/{id}/reply: record that the owner replied (ADR 0052). */
export interface RecordReplyRequest {
  recorded_by: string;
  note?: string;
}

export interface CreateRequestsRequest {
  finding_id?: string;
  all_not_asked?: boolean;
  requested_by: string;
}
