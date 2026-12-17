import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import type { RegisterResponse } from "@trappetarn/controls";
import * as agentsRoute from "@/app/v1/agents/route";
import * as eventsRoute from "@/app/v1/events/route";
import { sql } from "@/lib/db";
import {
  closeDbAfterAll,
  columnsContaining,
  describeDb,
  freshIp,
  hookEvent,
  jsonRequest,
  registration,
} from "./helpers";

closeDbAfterAll();

/** Real payloads recorded from Claude Code in the hooks spike (anonymised). */
const FIXTURE = path.resolve(__dirname, "../../../fixtures/hook-payloads/spike-2026-11-21.jsonl");

describeDb("recorded Claude Code payloads (hooks spike)", () => {
  it("ingests every real payload, derives approvals and keeps no content or paths", async () => {
    const reg = await agentsRoute.POST(
      jsonRequest("POST", "/v1/agents", registration({ connectors: [], allowed_tools: [] }), {
        "x-forwarded-for": freshIp(),
      }),
    );
    const { agent_id, token } = (await reg.json()) as RegisterResponse;

    // Give the session a unique id so the test can run repeatedly against one database.
    const session = `spike-${Date.now()}`;
    const lines = readFileSync(FIXTURE, "utf8").trim().split("\n");
    for (const line of lines) {
      const event = { ...JSON.parse(line), session_id: session };
      const res = await eventsRoute.POST(hookEvent(token, event));
      expect([200, 202]).toContain(res.status);
    }

    const runs = await sql()`select tool_name, approval from events
      where agent_id = ${agent_id} and type = 'tool_run' order by occurred_at`;
    // Auto mode: Bash and Write ran autonomously. Default mode: two approved Writes.
    // The denied Bash never ran, so it isn't a tool run.
    expect(runs.map((r) => `${r.tool_name}:${r.approval}`)).toEqual([
      "Bash:autonomous",
      "Write:autonomous",
      "Write:human",
      "Write:human",
    ]);

    // permission_suggestions carries the denied command; paths carry the username in real use.
    expect(await columnsContaining("touch /Users")).toEqual([]);
    expect(await columnsContaining("/Users/demo")).toEqual([]);
    expect(await columnsContaining("scratchpad")).toEqual([]);
    // Real content shapes (command, stdout, file contents, permission suggestions) carry a marker.
    expect(await columnsContaining("CANARY-7f3a")).toEqual([]);
  });
});
