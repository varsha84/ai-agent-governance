/** Synthetic data factories for tests. Not product data. */
import { classifyTool } from "./classify";
import type {
  Agent,
  Approval,
  Connector,
  ControlId,
  EvaluationContext,
  NormalizedEvent,
  PolicySetting,
  RawHookEvent,
  ToolException,
} from "./types";

export const REGISTERED_AT = "2026-11-21T10:00:00.000Z";
export const NOW = "2026-11-21T18:00:00.000Z";

export function agent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: "agent-1",
    name: "Invoice triage",
    owner_name: "Lisa",
    purpose: "Triage invoices",
    business_process: null,
    team_label: "team-a",
    show_in_demo: true,
    folder_name: "invoice-triage",
    platform: "claude_code",
    source: "hooks",
    registered_at: REGISTERED_AT,
    last_seen_at: null,
    allowed_tools: [],
    default_mode: null,
    approved_at: null,
    approved_by: null,
    decommissioned_at: null,
    flagged: false,
    discovered: false,
    ...overrides,
  };
}

export function connector(server: string, tools: string[]): Connector {
  return { agent_id: "agent-1", server, tools };
}

export function exception(tool_name: string): ToolException {
  return {
    id: `exc-${tool_name}`,
    agent_id: "agent-1",
    tool_name,
    reason: "fixed internal list",
    granted_by: "grc",
    granted_at: REGISTERED_AT,
  };
}

export function setting(
  control_id: ControlId,
  enabled: boolean,
  params: PolicySetting["params"] = {},
): PolicySetting {
  return { control_id, enabled, params, changed_by: "grc", changed_at: REGISTERED_AT };
}

/** Builds normalized events with increasing timestamps (one minute apart) from a start time. */
export class EventLog {
  events: NormalizedEvent[] = [];
  private seq = 0;
  private clock: number;

  constructor(start = "2026-11-21T11:00:00.000Z") {
    this.clock = Date.parse(start);
  }

  at(iso: string): this {
    this.clock = Date.parse(iso);
    return this;
  }

  private push(
    e: Omit<NormalizedEvent, "id" | "agent_id" | "occurred_at" | "programs"> & {
      programs?: string[];
    },
  ): NormalizedEvent {
    const ev: NormalizedEvent = {
      id: `ev-${++this.seq}`,
      agent_id: "agent-1",
      occurred_at: new Date(this.clock).toISOString(),
      programs: [],
      ...e,
    };
    this.clock += 60_000;
    this.events.push(ev);
    return ev;
  }

  start(session_id: string, reported_by: NormalizedEvent["reported_by"] = "harness") {
    return this.push({
      session_id,
      type: "session_start",
      tool_name: null,
      connector: null,
      tool_class: null,
      approval: null,
      reported_by,
    });
  }

  end(session_id: string, reported_by: NormalizedEvent["reported_by"] = "harness") {
    return this.push({
      session_id,
      type: "session_end",
      tool_name: null,
      connector: null,
      tool_class: null,
      approval: null,
      reported_by,
    });
  }

  run(
    session_id: string,
    tool_name: string,
    approval: Approval,
    reported_by: NormalizedEvent["reported_by"] = "harness",
    programs: string[] = [],
  ) {
    const c = classifyTool(tool_name);
    return this.push({
      session_id,
      type: "tool_run",
      tool_name,
      connector: c.connector,
      tool_class: c.tool_class,
      approval,
      reported_by,
      programs,
    });
  }
}

export function ctx(overrides: Partial<EvaluationContext> = {}): EvaluationContext {
  return {
    agent: agent(),
    connectors: [],
    exceptions: [],
    events: [],
    instructionReview: null,
    settings: {},
    now: NOW,
    ...overrides,
  };
}

/** Builds raw hook events for one session, in arrival order. */
export class HookLog {
  events: RawHookEvent[] = [];
  private seq = 0;

  constructor(private session_id = "s1") {}

  private push(hook_event: string, tool_name: string | null, tool_use_id: string | null) {
    const ev: RawHookEvent = {
      id: `raw-${++this.seq}`,
      agent_id: "agent-1",
      session_id: this.session_id,
      hook_event,
      tool_name,
      tool_use_id,
      permission_mode: "default",
      programs: [],
      received_at: new Date(Date.parse(REGISTERED_AT) + this.seq * 1000).toISOString(),
    };
    this.events.push(ev);
    return ev;
  }

  sessionStart() {
    return this.push("SessionStart", null, null);
  }
  pre(tool: string, id: string) {
    return this.push("PreToolUse", tool, id);
  }
  permissionRequest(tool: string) {
    return this.push("PermissionRequest", tool, null);
  }
  permissionDenied(tool: string, id: string) {
    return this.push("PermissionDenied", tool, id);
  }
  post(tool: string, id: string) {
    return this.push("PostToolUse", tool, id);
  }
}
