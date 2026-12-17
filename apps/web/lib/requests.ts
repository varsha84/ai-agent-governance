/**
 * F33: requests to agent owners (ADR 0021). Runa asks the owner by itself when a policy starts failing;
 * the governance team can ask about any other finding, or ask to retire an idle agent. A request is
 * resolved when its policy passes again, closed when the agent is retired, or withdrawn by hand.
 */
import {
  policyTitle,
  requestSeverity,
  type EvidenceRecord,
  type AgentListItem,
  type AgentListResponse,
  type ControlId,
  type FindingListResponse,
  type FindingView,
  type OwnerRequestView,
  type PolicyResult,
  type RequestListResponse,
  type RequestStatus,
  type RetiredAgentView,
} from "@trappetarn/controls";
import { agentUrl, substituteHost } from "./config";
import { findingList } from "./findings";
import {
  insertRequests,
  isMissingMigration,
  evidenceHistory,
  latestEvidence,
  listReplies,
  listRequests,
  type ReplyRow,
  type RequestRow,
} from "./repository";
import { agentList } from "./read-model";

import { RUNA } from "./runa";
export { RUNA };

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function requestTitle(r: Pick<RequestRow, "kind" | "control_id">): string {
  if (r.kind === "retire") return "Retire this agent, or say why it should stay";
  return `Fix: ${r.control_id ? policyTitle(r.control_id) : "a failing policy"}`;
}

/** The message the governance team can send the owner by email or chat. Plain, short, actionable. */
function ownerMessage(
  r: Pick<RequestRow, "kind">,
  agent: { id: string; name: string; owner_name: string | null },
  failing: { reason: string; fix_prompt: string | null } | null,
): string {
  const hi = agent.owner_name ? `Hi ${agent.owner_name},` : "Hi,";
  const link = `Details: ${agentUrl(agent.id)}`;
  if (r.kind === "retire") {
    return [
      hi,
      `your AI agent "${agent.name}" has not run for a while but still has access to company systems.`,
      "Can we retire it? If you still need it, reply with what it is used for.",
      link,
    ].join("\n\n");
  }
  return [
    hi,
    `your AI agent "${agent.name}" breaks a company policy: ${oneLine(failing?.reason ?? "see the link below")}.`,
    failing?.fix_prompt
      ? `To fix it, paste this into Claude in the agent's folder:\n"${oneLine(substituteHost(failing.fix_prompt))}"`
      : "Please fix it, or tell us if you need help.",
    link,
  ].join("\n\n");
}

type AgentRef = OwnerRequestView["agent"];
/** An agent as the request log needs it: its risk tier sets how critical a fix is (null once retired). */
type AgentInput = AgentRef & { risk_tier: AgentListItem["risk_tier"] | null };

/** The latest reply per request. Empty before migration 20261122170000: the log still works. */
async function repliesFor(requestIds: string[]): Promise<Map<string, ReplyRow>> {
  try {
    return new Map((await listReplies(requestIds)).map((r) => [r.request_id, r]));
  } catch (err) {
    if (!isMissingMigration(err)) throw err;
    return new Map();
  }
}

/**
 * A fix request is resolved when its policy passes or no longer applies to the agent. A policy the
 * governance team switched off (a `grc` "not applicable" row) is not a fix: the request stays open, so
 * switching the policy back on doesn't ask the owner a second time.
 */
function isFixed(e: Pick<EvidenceRecord, "status" | "sources">): boolean {
  if (e.status === "pass") return true;
  return e.status === "not_applicable" && !e.sources.includes("grc");
}

/** Request views for the given agents, newest first. `[]` before the migration. */
export async function requestViews(
  agents: AgentInput[],
  /** Retired agents (also in `agents`) and when they were retired. */
  retiredAgentIds: Map<string, string> = new Map(),
): Promise<OwnerRequestView[]> {
  const byId = new Map(agents.map((a) => [a.id, a]));
  const rows = await listRequests([...byId.keys()]);
  const evidence = await latestEvidence([...new Set(rows.map((r) => r.agent_id))]);
  const latest = new Map(evidence.map((e) => [`${e.agent_id}:${e.control_id}`, e]));
  const replies = await repliesFor(rows.map((r) => r.id));
  const out: OwnerRequestView[] = [];
  for (const r of rows) {
    const input = byId.get(r.agent_id);
    if (!input) continue;
    const { risk_tier, ...agent } = input;
    const reply = replies.get(r.id);
    const retiredAt = retiredAgentIds.get(r.agent_id) ?? null;
    const e = r.control_id ? latest.get(`${r.agent_id}:${r.control_id}`) : undefined;
    let status: RequestStatus = "open";
    let closedAt: string | null = null;
    if (r.withdrawn_at) {
      status = "withdrawn";
      closedAt = r.withdrawn_at;
    } else if (retiredAt) {
      status = "retired";
      closedAt = retiredAt;
    } else if (r.kind === "fix" && e && isFixed(e)) {
      status = "resolved";
      closedAt = e.evaluated_at;
    }
    out.push({
      id: r.id,
      kind: r.kind,
      control_id: r.control_id,
      title: requestTitle(r),
      requested_by: r.requested_by,
      requested_at: r.requested_at,
      status,
      closed_at: closedAt,
      closed_by: status === "withdrawn" ? r.withdrawn_by : null,
      channel:
        agent.source === "hooks" && agent.platform === "claude_code" ? "claude_code" : "message",
      message: ownerMessage(r, agent, e && e.status === "fail" ? e : null),
      agent,
      owner_directory: null,
      // A retired agent's tier is unknown; its requests are closed, so "low" only orders them last.
      severity: requestSeverity(r.kind, r.control_id, risk_tier ?? "low"),
      replied_at: reply?.replied_at ?? null,
      replied_by: reply?.recorded_by ?? null,
      reply_note: reply?.note ?? null,
    });
  }
  return out;
}

function agentRef(a: FindingView["agent"] | AgentListItem | RetiredAgentView): AgentInput {
  return {
    risk_tier: "risk_tier" in a ? a.risk_tier : null,
    id: a.id,
    name: a.name,
    owner_name: a.owner_name,
    team_label: a.team_label,
    platform: a.platform,
    source: a.source,
  };
}

/** Which request (kind, policy) a finding turns into, or null for findings no owner can act on. */
function requestFor(
  f: FindingView,
): { kind: "fix" | "retire"; control_id: ControlId | null } | null {
  if (f.kind === "idle") return { kind: "retire", control_id: null };
  if (f.kind === "flagged") return null;
  return { kind: "fix", control_id: f.kind };
}

/** The key a finding and its open request share. */
function requestKey(agentId: string, kind: string, controlId: string | null): string {
  return `${agentId}:${kind}:${controlId ?? ""}`;
}

function attachOpenRequests(findings: FindingListResponse, views: OwnerRequestView[]) {
  const open = new Map(
    views
      .filter((r) => r.status === "open")
      .map((r) => [requestKey(r.agent.id, r.kind, r.control_id), r]),
  );
  for (const f of findings.findings) {
    const want = requestFor(f);
    const r = want ? open.get(requestKey(f.agent.id, want.kind, want.control_id)) : undefined;
    f.request = r ? { id: r.id, requested_by: r.requested_by, requested_at: r.requested_at } : null;
  }
}

/** Findings with their open request attached (Security issues tab). Works before the migration too. */
export async function findingsWithRequests(includeFixtures: boolean): Promise<FindingListResponse> {
  const list = await findingList(includeFixtures);
  let views: OwnerRequestView[] = [];
  try {
    const agents = new Map(list.findings.map((f) => [f.agent.id, agentRef(f.agent)]));
    views = await requestViews([...agents.values()]);
  } catch (err) {
    if (!isMissingMigration(err)) throw err;
  }
  attachOpenRequests(list, views);
  return list;
}

/**
 * Every request on the inventory's agents (live and retired), and how many findings no one has asked
 * the owner about yet (the "not asked" list on Open employee tasks), for the management report. Null until
 * migration 20261122120000 has run.
 */
export async function requestsFor(
  list: AgentListResponse,
  findings: FindingListResponse,
): Promise<{ requests: OwnerRequestView[]; not_asked: number } | null> {
  try {
    const agents = new Map(list.agents.map((a) => [a.id, agentRef(a)]));
    for (const a of list.retired) agents.set(a.id, agentRef(a));
    const requests = await requestViews(
      [...agents.values()],
      new Map(list.retired.map((a) => [a.id, a.decommissioned_at])),
    );
    attachOpenRequests(findings, requests);
    return {
      requests,
      not_asked: findings.findings.filter((f) => !f.request && requestFor(f)).length,
    };
  } catch (err) {
    if (!isMissingMigration(err)) throw err;
    return null;
  }
}

/** GET /v1/requests. Loads the inventory once and shares it with the findings. */
export async function requestList(includeFixtures: boolean): Promise<RequestListResponse> {
  const list = await agentList(includeFixtures);
  const findings = await findingList(includeFixtures, list);
  try {
    // Every agent, including ones with only closed requests and retired ones, so the log is complete.
    const agents = new Map(list.agents.map((a) => [a.id, agentRef(a)]));
    for (const a of list.retired) agents.set(a.id, agentRef(a));
    const directory = new Map(list.agents.map((a) => [a.id, a.owner_directory]));
    const requests = await requestViews(
      [...agents.values()],
      new Map(list.retired.map((a) => [a.id, a.decommissioned_at])),
    );
    attachOpenRequests(findings, requests);
    for (const r of requests) r.owner_directory = directory.get(r.agent.id) ?? null;
    return {
      available: true,
      requests,
      not_asked: findings.findings.filter((f) => !f.request && requestFor(f)),
    };
  } catch (err) {
    if (!isMissingMigration(err)) throw err;
    return { available: false, requests: [], not_asked: [] };
  }
}

/** POST /v1/requests: asks the owners about the given findings. Returns how many were sent. */
export async function askOwners(
  findingIds: string[] | "all_not_asked",
  by: string,
  includeFixtures = true,
): Promise<number> {
  const { not_asked, available } = await requestList(includeFixtures);
  if (!available) throw Object.assign(new Error("migration missing"), { code: "42P01" });
  // Only findings with an owner to ask; "No accountable owner" goes to the governance team itself.
  const askable = not_asked.filter((f) => f.agent.owner_name);
  const chosen =
    findingIds === "all_not_asked" ? askable : askable.filter((f) => findingIds.includes(f.id));
  const rows = chosen.flatMap((f) => {
    const r = requestFor(f);
    return r ? [{ agent_id: f.agent.id, ...r }] : [];
  });
  await insertRequests(rows, by);
  return rows.length;
}

/**
 * Called after screening wrote evidence: every policy that just started failing gets a request to the
 * owner, sent by Runa. Never throws: a request is a courtesy on top of the evidence, not part of it.
 */
export async function askOwnerAboutNewFailures(
  agent: { id: string; owner_name: string | null },
  newlyFailing: PolicyResult[],
  at: Date | null,
): Promise<void> {
  // No owner, nobody to ask: the finding stays under "Not asked yet" as "No owner to ask".
  if (!newlyFailing.length || !agent.owner_name) return;
  const agentId = agent.id;
  try {
    // Skip a policy whose earlier request is still open: e.g. it was switched off and on again, which
    // doesn't fix anything. A request counts as closed once the policy passed after it was sent.
    const [requests, history] = await Promise.all([
      listRequests([agentId]),
      evidenceHistory(agentId),
    ]);
    const stillOpen = (controlId: string) =>
      requests.some(
        (r) =>
          r.kind === "fix" &&
          r.control_id === controlId &&
          !r.withdrawn_at &&
          !history.some(
            (e) => e.control_id === controlId && isFixed(e) && e.evaluated_at > r.requested_at,
          ),
      );
    const rows = newlyFailing
      .filter((f) => !stillOpen(f.control_id))
      .map((f) => ({
        agent_id: agentId,
        kind: "fix" as const,
        control_id: f.control_id,
      }));
    await insertRequests(rows, RUNA, at);
  } catch (err) {
    if (!isMissingMigration(err)) console.warn("[requests] could not record owner request", err);
  }
}

/** The SessionStart line for an open retire request. Fixed text only (F23: informs, never instructs). */
export async function openRetireRequest(agentId: string): Promise<boolean> {
  try {
    const rows = await listRequests([agentId]);
    return rows.some((r) => r.kind === "retire" && !r.withdrawn_at);
  } catch {
    return false;
  }
}
