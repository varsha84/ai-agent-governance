/** ADR 0029: a person confirms or overrides the AI Act level Runa suggests, over the API. */
import { beforeAll, expect, it } from "vitest";
import type { AgentDetail, RegisterResponse } from "@trappetarn/controls";
import * as levelRoute from "@/app/v1/agents/[id]/ai-act-level/route";
import * as agentsRoute from "@/app/v1/agents/route";
import { registrationLimiter } from "@/lib/rate-limit";
import {
  DASHBOARD_AUTH,
  closeDbAfterAll,
  describeDb,
  freshIp,
  jsonRequest,
  params,
  registration,
} from "./helpers";

closeDbAfterAll();

function classify(id: string, body: Record<string, unknown>, auth: string | null = DASHBOARD_AUTH) {
  return levelRoute.POST(
    jsonRequest("POST", `/v1/agents/${id}/ai-act-level`, body, auth ? { Authorization: auth } : {}),
    params({ id }),
  );
}

describeDb("AI Act level API (ADR 0029)", () => {
  let id: string;

  beforeAll(async () => {
    registrationLimiter.reset();
    const res = await agentsRoute.POST(
      jsonRequest(
        "POST",
        "/v1/agents",
        registration({
          name: "Applicant triage",
          purpose: "Screens applicants against the job profile.",
        }),
        { "x-forwarded-for": freshIp() },
      ),
    );
    id = ((await res.json()) as RegisterResponse).agent_id;
  });

  it("needs the dashboard password, a known level and a name", async () => {
    expect((await classify(id, { level: "high", decided_by: "Lisa" }, null)).status).toBe(401);
    expect((await classify(id, { level: "severe", decided_by: "Lisa" })).status).toBe(400);
    expect((await classify(id, { level: "high" })).status).toBe(400);
  });

  it("confirms Runa's suggestion without a reason", async () => {
    const res = await classify(id, { level: "high", decided_by: "Lisa" });
    expect(res.status).toBe(200);
    const a = (await res.json()) as AgentDetail;
    expect(a.ai_act_suggested).toBe("high");
    expect(a.ai_act_level).toBe("high");
    expect(a.ai_act_confirmed).toMatchObject({ level: "high", decided_by: "Lisa" });
    expect(a.ai_act_review).toBe(false);
  });

  it("needs a reason to differ from the suggestion, and keeps the history", async () => {
    expect((await classify(id, { level: "minimal", decided_by: "Lisa" })).status).toBe(400);
    const res = await classify(id, {
      level: "minimal",
      reason: "Only drafts a shortlist; a recruiter decides (Art 6(3)).",
      decided_by: "Ana",
    });
    expect(res.status).toBe(200);
    const a = (await res.json()) as AgentDetail;
    expect(a.ai_act_level).toBe("minimal");
    expect(a.ai_act_suggested).toBe("high");
    expect(a.ai_act_history.map((h) => [h.level, h.decided_by])).toEqual([
      ["minimal", "Ana"],
      ["high", "Lisa"],
    ]);
  });
});
