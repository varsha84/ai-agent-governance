/**
 * Typed browser-side fetchers for the dashboard read API (packages/controls/src/read-api.ts).
 * Same origin: the browser sends the dashboard's basic-auth credentials itself.
 * With NEXT_PUBLIC_USE_MOCKS=1 every call is answered from lib/mock-data.ts instead.
 */
import type {
  ActionLevelListResponse,
  ActionLevelUpdateRequest,
  ActionLevelUpdateResponse,
  AgentDetail,
  CreateRequestsRequest,
  AiActClassificationRequest,
  DecisionRequest,
  DirectoryImportRequest,
  DirectoryImportResult,
  DirectoryResponse,
  AgentListResponse,
  EvidenceView,
  FindingListResponse,
  PolicyListResponse,
  PolicyUpdateRequest,
  PolicyUpdateResponse,
  RecordReplyRequest,
  RequestListResponse,
  TestingListResponse,
  TestingUpdateRequest,
  TestingUpdateResponse,
  ToolRunView,
} from "@trappetarn/controls";
import {
  MockNotFoundError,
  mockGetAgent,
  mockGetEvidence,
  mockGetRuns,
  mockListActionLevels,
  mockListAgents,
  mockListFindings,
  mockListPolicies,
  mockListRiskLevels,
  mockListTesting,
  mockRecheck,
  mockUpdateActionLevel,
  mockUpdatePolicy,
  mockUpdateRiskLevel,
  mockUpdateTesting,
} from "./mock-data";
import type {
  RiskLevelListResponse,
  RiskLevelUpdateRequest,
  RiskLevelUpdateResponse,
} from "./risk-levels";

export const USE_MOCKS = process.env.NEXT_PUBLIC_USE_MOCKS === "1";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * A request that hasn't answered by then is abandoned, so a stuck server request surfaces as an
 * error and polling tries again, instead of leaving the page on its loading state indefinitely.
 */
export const REQUEST_TIMEOUT_MS = 15_000;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  let res: Response;
  let text: string;
  try {
    res = await fetch(path, {
      ...init,
      signal,
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json", ...init?.headers },
    });
    text = await res.text();
  } catch (err) {
    // The caller's own abort propagates unchanged; the poller ignores it.
    if (init?.signal?.aborted) throw err;
    if (timeout.aborted) throw new ApiError(0, "The server took too long to answer");
    throw new ApiError(0, "Network error");
  }
  if (!res.ok) {
    // Our API answers errors as { error: "<plain sentence>" }: show that, not "409 Conflict".
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = JSON.parse(text) as { error?: unknown };
      if (typeof body.error === "string" && body.error) message = body.error;
    } catch {
      // Not JSON (e.g. the password prompt's 401): keep the status line.
    }
    throw new ApiError(res.status, message);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

/** Small artificial latency so mock mode exercises loading states. */
async function mock<T>(produce: () => T, signal?: AbortSignal): Promise<T> {
  await new Promise((r) => setTimeout(r, 120));
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  try {
    return produce();
  } catch (err) {
    if (err instanceof MockNotFoundError) throw new ApiError(404, err.message);
    throw err;
  }
}

const enc = encodeURIComponent;

export function listAgents(includeFixtures: boolean, signal?: AbortSignal) {
  if (USE_MOCKS) return mock(() => mockListAgents(includeFixtures), signal);
  return request<AgentListResponse>(`/v1/agents?include_fixtures=${includeFixtures}`, { signal });
}

export function getAgent(id: string, signal?: AbortSignal) {
  if (USE_MOCKS) return mock(() => mockGetAgent(id), signal);
  return request<AgentDetail>(`/v1/agents/${enc(id)}`, { signal });
}

export function getRuns(id: string, limit = 50, signal?: AbortSignal) {
  if (USE_MOCKS) return mock(() => mockGetRuns(id, limit), signal);
  return request<{ runs: ToolRunView[] }>(`/v1/agents/${enc(id)}/runs?limit=${limit}`, { signal });
}

export function getEvidence(id: string, signal?: AbortSignal) {
  if (USE_MOCKS) return mock(() => mockGetEvidence(id), signal);
  return request<{ evidence: EvidenceView[] }>(`/v1/agents/${enc(id)}/evidence`, { signal });
}

/** Runs every policy now and always writes evidence. The response body is not used. */
export function recheckAgent(id: string) {
  if (USE_MOCKS) return mock(() => mockRecheck(id));
  return request<unknown>(`/v1/agents/${enc(id)}/recheck`, { method: "POST" });
}

/** F28: every policy with its setting in force. */
export function listPolicies(includeFixtures: boolean, signal?: AbortSignal) {
  if (USE_MOCKS) return mock(() => mockListPolicies(includeFixtures), signal);
  return request<PolicyListResponse>(`/v1/policies?include_fixtures=${includeFixtures}`, {
    signal,
  });
}

/** F28: switch a policy on or off, or change its setting. Re-screens every agent. */
export function updatePolicy(id: string, body: PolicyUpdateRequest) {
  if (USE_MOCKS) return mock(() => mockUpdatePolicy(id, body));
  return request<PolicyUpdateResponse>(`/v1/policies/${enc(id)}`, {
    method: "PUT",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

/** ADR 0010: the three testing types and which are on. */
export function listTesting(signal?: AbortSignal) {
  if (USE_MOCKS) return mock(() => mockListTesting(), signal);
  return request<TestingListResponse>("/v1/testing", { signal });
}

/** ADR 0010: switch a testing type on or off. Re-screens every agent. */
export function updateTesting(body: TestingUpdateRequest) {
  if (USE_MOCKS) return mock(() => mockUpdateTesting(body));
  return request<TestingUpdateResponse>("/v1/testing", {
    method: "PUT",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

/** ADR 0011: every known action with its level. */
export function listActionLevels(includeFixtures: boolean, signal?: AbortSignal) {
  if (USE_MOCKS) return mock(() => mockListActionLevels(), signal);
  return request<ActionLevelListResponse>(`/v1/action-levels?include_fixtures=${includeFixtures}`, {
    signal,
  });
}

/** ADR 0011: set an action's level ("default" removes the override). Re-screens every agent. */
export function updateActionLevel(body: ActionLevelUpdateRequest) {
  if (USE_MOCKS) return mock(() => mockUpdateActionLevel(body));
  return request<ActionLevelUpdateResponse>("/v1/action-levels", {
    method: "PUT",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

/** ADR 0027: every Risk levels row with the level in force. */
export function listRiskLevels(signal?: AbortSignal) {
  if (USE_MOCKS) return mock(() => mockListRiskLevels(), signal);
  return request<RiskLevelListResponse>("/v1/risk-levels", { signal });
}

/** ADR 0027: move a row to another level ("default" puts it back). Stored with who changed it. */
export function updateRiskLevel(body: RiskLevelUpdateRequest) {
  if (USE_MOCKS) return mock(() => mockUpdateRiskLevel(body));
  return request<RiskLevelUpdateResponse>("/v1/risk-levels", {
    method: "PUT",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

/** Security issues tab: everything InfoSec should act on, most severe first. */
export function listFindings(includeFixtures: boolean, signal?: AbortSignal) {
  if (USE_MOCKS) return mock(() => mockListFindings(includeFixtures), signal);
  return request<FindingListResponse>(`/v1/findings?include_fixtures=${includeFixtures}`, {
    signal,
  });
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
  headers: { "Content-Type": "application/json" },
});

const noMocks = () =>
  Promise.reject(new ApiError(501, "Not available with NEXT_PUBLIC_USE_MOCKS=1"));

/** F26: approve, revoke approval, flag, unflag or retire an agent. Returns the updated agent. */
export function decideAgent(id: string, body: DecisionRequest) {
  if (USE_MOCKS) return noMocks();
  return request<AgentDetail>(`/v1/agents/${enc(id)}/decision`, json("POST", body));
}

/** ADR 0029: confirm Runa's suggested AI Act level, or set another with a reason. */
export function classifyAiAct(id: string, body: AiActClassificationRequest) {
  if (USE_MOCKS) return noMocks();
  return request<AgentDetail>(`/v1/agents/${enc(id)}/ai-act-level`, json("POST", body));
}

/** F33: every request to an owner, and the findings nobody has asked about yet. */
export function listRequests(includeFixtures: boolean, signal?: AbortSignal) {
  if (USE_MOCKS) return noMocks();
  return request<RequestListResponse>(`/v1/requests?include_fixtures=${includeFixtures}`, {
    signal,
  });
}

/** F33: ask the owner about one finding, or about every finding not asked about yet. */
export function askOwners(body: CreateRequestsRequest) {
  if (USE_MOCKS) return noMocks();
  return request<{ sent: number }>("/v1/requests", json("POST", body));
}

/** F33: close an open request by hand. */
export function withdrawRequest(id: string, withdrawnBy: string) {
  if (USE_MOCKS) return noMocks();
  return request<unknown>(
    `/v1/requests/${enc(id)}/withdraw`,
    json("POST", { withdrawn_by: withdrawnBy }),
  );
}

/** ADR 0052: record that the agent's owner replied to a request. */
export function recordReply(id: string, body: RecordReplyRequest) {
  if (USE_MOCKS) return noMocks();
  return request<unknown>(`/v1/requests/${enc(id)}/reply`, json("POST", body));
}

/** ADR 0020: the employee directories in force, and the owners they don't cover. */
export function getDirectory(includeFixtures: boolean, signal?: AbortSignal) {
  if (USE_MOCKS)
    return mock<DirectoryResponse>(
      () => ({ available: false, imports: [], unmatched_owners: [], owners_matched: 0 }),
      signal,
    );
  return request<DirectoryResponse>(`/v1/directory?include_fixtures=${includeFixtures}`, {
    signal,
  });
}

/** ADR 0020: replace the uploaded employee directory with a CSV file's people. */
export function uploadDirectory(body: DirectoryImportRequest) {
  if (USE_MOCKS) return noMocks();
  return request<DirectoryImportResult>("/v1/directory", json("POST", body));
}
