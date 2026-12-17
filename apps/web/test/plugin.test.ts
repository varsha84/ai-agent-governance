/**
 * ADR 0016: the Runa plugin's per-person tokens, against the test database. A person signs up once;
 * their token reports every folder; an unknown folder becomes a discovered agent; /runa:connect
 * registers it in place.
 */
import { beforeEach, expect, it } from "vitest";
import type { AgentDetail, PersonResponse, ReregisterResponse } from "@trappetarn/controls";
import * as agentRoute from "@/app/v1/agents/[id]/route";
import * as agentsRoute from "@/app/v1/agents/route";
import * as selfRoute from "@/app/v1/agents/self/route";
import * as eventsRoute from "@/app/v1/events/route";
import * as peopleRoute from "@/app/v1/people/route";
import { DISCOVERED_NOTICE, cleanFolderName } from "@/lib/callers";
import { sql } from "@/lib/db";
import { eventLimiter, registrationLimiter } from "@/lib/rate-limit";
import { proxy } from "@/proxy";
import { NextRequest } from "next/server";
import {
  closeDbAfterAll,
  columnsContaining,
  dashboardGet,
  describeDb,
  freshIp,
  hookEvent,
  jsonRequest,
  params,
  registration,
} from "./helpers";

closeDbAfterAll();

const CANARY = "CANARY-7f3a";

async function signUp(body: unknown = { name: "Ana Jensen", team_label: "Team Fjord" }) {
  return peopleRoute.POST(
    jsonRequest("POST", "/v1/people", body, { "x-forwarded-for": freshIp() }),
  );
}

function folderHeaders(key: string, name: string) {
  return { "X-Runa-Folder": key, "X-Runa-Folder-Name": name };
}

async function send(
  token: string,
  event: Record<string, unknown>,
  headers: Record<string, string>,
) {
  return eventsRoute.POST(hookEvent(token, event, headers));
}

async function detail(id: string): Promise<AgentDetail> {
  return (await agentRoute.GET(dashboardGet(`/v1/agents/${id}`), params({ id }))).json();
}

async function agentsFor(personId: string) {
  return sql()`select id, name, folder_key, discovered, owner_name, team_label, token_hash
    from agents where person_id = ${personId} order by name`;
}

describeDb("Runa plugin: per-person tokens (ADR 0016)", () => {
  beforeEach(() => {
    registrationLimiter.reset();
    eventLimiter.reset();
  });

  it("signs a person up once and stores only the token's hash", async () => {
    const res = await signUp();
    expect(res.status).toBe(201);
    const body = (await res.json()) as PersonResponse;
    expect(body.token).toMatch(/^tp_[A-Za-z0-9_-]{43}$/);
    const [row] =
      await sql()`select name, team_label, token_hash from people where id = ${body.person_id}`;
    expect(row).toMatchObject({ name: "Ana Jensen", team_label: "Team Fjord" });
    expect(row.token_hash).not.toContain(body.token);
    expect(await columnsContaining(body.token)).toEqual([]);
  });

  it("rejects a sign-up without a name or team", async () => {
    expect((await signUp({ team_label: "x" })).status).toBe(400);
    expect((await signUp({ name: "x", team_label: " " })).status).toBe(400);
    expect((await signUp("nope")).status).toBe(400);
  });

  it("is public, and an unknown person token is refused", async () => {
    const post = new NextRequest("https://trappetarn.test/v1/people", { method: "POST" });
    expect(proxy(post).status).toBe(200);
    const res = await send(
      "tp_unknown",
      { hook_event_name: "SessionStart", session_id: "x" },
      folderHeaders("a".repeat(32), "x"),
    );
    expect(res.status).toBe(401);
  });

  it("an unknown folder becomes one discovered agent, owned by the person, told to connect", async () => {
    const { person_id, token } = (await (await signUp()).json()) as PersonResponse;
    const folder = folderHeaders("0123456789abcdef0123456789abcdef", "weekly-report");
    const base = { session_id: `s-${person_id}`, cwd: "/Users/ana/weekly-report" };

    const start = await send(token, { ...base, hook_event_name: "SessionStart" }, folder);
    expect(start.status).toBe(200);
    expect(await start.text()).toContain(DISCOVERED_NOTICE);
    // Several events for the same folder, including two at once: still one agent.
    await Promise.all(
      ["t1", "t2"].map((id) =>
        send(
          token,
          {
            ...base,
            hook_event_name: "PreToolUse",
            tool_name: "mcp__github__create_issue",
            tool_use_id: id,
            tool_input: { body: CANARY },
          },
          folder,
        ),
      ),
    );
    await send(
      token,
      {
        ...base,
        hook_event_name: "PostToolUse",
        tool_name: "mcp__github__create_issue",
        tool_use_id: "t1",
        tool_input: { body: CANARY },
      },
      folder,
    );

    const agents = await agentsFor(person_id);
    expect(agents).toHaveLength(1);
    expect(agents[0]).toMatchObject({
      name: "weekly-report",
      discovered: true,
      owner_name: "Ana Jensen",
      team_label: "Team Fjord",
      token_hash: null,
    });
    const d = await detail(agents[0].id as string);
    expect(d.discovered).toBe(true);
    expect(d.status).toBe("needs_fixes");
    // It is screened like any agent: the run used a connector nobody registered, and wasn't approved.
    expect(d.failing_controls).toEqual(expect.arrayContaining(["OVS-1", "CFG-1"]));
    expect(await columnsContaining(CANARY)).toEqual([]);

    // Another folder of the same person is a second agent.
    await send(
      token,
      { session_id: "s2", hook_event_name: "SessionStart" },
      folderHeaders("fedcba9876543210fedcba9876543210", "invoice-triage"),
    );
    expect((await agentsFor(person_id)).map((a) => a.name)).toEqual([
      "invoice-triage",
      "weekly-report",
    ]);
  });

  it("/runa:connect registers the discovered folder in place, and its notice goes away", async () => {
    const { person_id, token } = (await (await signUp()).json()) as PersonResponse;
    const folder = folderHeaders("1111222233334444", "invoice-triage");
    await send(token, { session_id: "d1", hook_event_name: "SessionStart" }, folder);
    const [discovered] = await agentsFor(person_id);

    const put = await selfRoute.PUT(
      jsonRequest("PUT", "/v1/agents/self", registration({ allowed_tools: [] }), {
        Authorization: `Bearer ${token}`,
        ...folder,
      }),
    );
    expect(put.status).toBe(200);
    const body = (await put.json()) as ReregisterResponse;
    expect(body.agent_id).toBe(discovered.id);
    expect(body.results.find((r) => r.control_id === "INV-1")?.status).toBe("pass");

    const [registered] = await agentsFor(person_id);
    expect(registered).toMatchObject({
      id: discovered.id,
      name: "Invoice triage",
      discovered: false,
    });
    const summary = await (
      await send(token, { session_id: "d2", hook_event_name: "SessionStart" }, folder)
    ).text();
    expect(summary).not.toContain(DISCOVERED_NOTICE);
  });

  it("/runa:connect in a folder that never reported creates a registered agent", async () => {
    const { person_id, token } = (await (await signUp()).json()) as PersonResponse;
    const put = await selfRoute.PUT(
      jsonRequest("PUT", "/v1/agents/self", registration(), {
        Authorization: `Bearer ${token}`,
        ...folderHeaders("9999888877776666", "invoice-triage"),
      }),
    );
    expect(put.status).toBe(200);
    const agents = await agentsFor(person_id);
    expect(agents).toHaveLength(1);
    expect(agents[0]).toMatchObject({ discovered: false, folder_key: "9999888877776666" });

    // Owner and team default to the person's sign-up when the body leaves them out.
    const bare: Record<string, unknown> = registration();
    delete bare.owner_name;
    delete bare.team_label;
    const put2 = await selfRoute.PUT(
      jsonRequest("PUT", "/v1/agents/self", bare, {
        Authorization: `Bearer ${token}`,
        ...folderHeaders("5555444433332222", "bare"),
      }),
    );
    expect(put2.status).toBe(200);
    expect(
      (await agentsFor(person_id)).find((a) => a.folder_key === "5555444433332222"),
    ).toMatchObject({
      owner_name: "Ana Jensen",
      team_label: "Team Fjord",
    });
  });

  it("without a folder hash, the folder name stands in; folder names are cleaned", async () => {
    const { person_id, token } = (await (await signUp()).json()) as PersonResponse;
    await send(
      token,
      { session_id: "n1", hook_event_name: "SessionStart", cwd: "/Users/ana/notes" },
      { "X-Runa-Folder-Name": "notes" },
    );
    const [agent] = await agentsFor(person_id);
    expect(agent).toMatchObject({ folder_key: "name:notes", name: "notes" });
    expect(cleanFolderName("../../etc\npasswd<script>")).toBe("etcpasswdscript");
    expect(cleanFolderName("   ")).toBeNull();
  });

  it("agent tokens keep working as before", async () => {
    const res = await agentsRoute.POST(
      jsonRequest("POST", "/v1/agents", registration(), { "x-forwarded-for": freshIp() }),
    );
    const { token } = await res.json();
    const ev = await send(token, { session_id: "a1", hook_event_name: "SessionStart" }, {});
    expect(ev.status).toBe(200);
    expect(await ev.text()).not.toContain(DISCOVERED_NOTICE);
  });
});
