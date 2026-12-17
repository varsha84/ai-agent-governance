/**
 * ADR 0020 over the API, against the test database: uploading a directory CSV, owners matched on the
 * agent list and page, unmatched owners listed, a new upload replacing the old one, and the owner's
 * contact on Requests.
 */
import { beforeEach, expect, it } from "vitest";
import type {
  AgentDetail,
  AgentListResponse,
  DirectoryResponse,
  RegisterResponse,
  RequestListResponse,
} from "@trappetarn/controls";
import * as agentRoute from "@/app/v1/agents/[id]/route";
import * as agentsRoute from "@/app/v1/agents/route";
import * as directoryRoute from "@/app/v1/directory/route";
import * as requestsRoute from "@/app/v1/requests/route";
import { registrationLimiter } from "@/lib/rate-limit";
import { sql } from "@/lib/db";
import {
  DASHBOARD_AUTH,
  closeDbAfterAll,
  dashboardGet,
  describeDb,
  freshIp,
  jsonRequest,
  params,
  registration,
} from "./helpers";

closeDbAfterAll();

const RUN = Math.random().toString(36).slice(2, 8);
const IDA = `Ida Berg ${RUN}`;
const OLA = `Ola Hansen ${RUN}`;

function upload(csv: string, by: string | null = "Lisa", auth: string | null = DASHBOARD_AUTH) {
  return directoryRoute.POST(
    jsonRequest(
      "POST",
      "/v1/directory",
      { csv, file_name: "people.csv", imported_by: by },
      auth ? { Authorization: auth } : {},
    ),
  );
}

async function register(owner: string): Promise<RegisterResponse> {
  const res = await agentsRoute.POST(
    jsonRequest("POST", "/v1/agents", registration({ owner_name: owner }), {
      "x-forwarded-for": freshIp(),
    }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as RegisterResponse;
}

async function list(): Promise<AgentListResponse> {
  return (await agentsRoute.GET(dashboardGet("/v1/agents?include_fixtures=false"))).json();
}

async function status(): Promise<DirectoryResponse> {
  return (await directoryRoute.GET(dashboardGet("/v1/directory?include_fixtures=false"))).json();
}

describeDb("Employee directory API (ADR 0020)", () => {
  beforeEach(() => registrationLimiter.reset());

  it("needs the dashboard password, a name to sign with, and a name column", async () => {
    expect((await upload("name\nIda", "Lisa", null)).status).toBe(401);
    expect((await upload("name\nIda", "")).status).toBe(400);
    const bad = await upload("email,department\nx@y.example,IT");
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toMatch(/name/);
    expect((await directoryRoute.GET(dashboardGet("/v1/directory", null))).status).toBe(401);
  });

  it("matches owners to people, shows their department, and lists who isn't matched", async () => {
    const ida = await register(IDA.toUpperCase()); // case doesn't matter
    const stranger = await register(`Nobody ${RUN}`);

    const res = await upload(
      `name,email,chat handle,department,team,manager,status,salary\n` +
        `${IDA},ida.${RUN}@acme.example,@ida,Finance,AP,${OLA},active,123\n` +
        `${OLA},ola.${RUN}@acme.example,,Finance,,,active,456\n` +
        `,nobody@acme.example,,,,,,\n`,
    );
    expect(res.status).toBe(201);
    const result = await res.json();
    expect(result.import).toMatchObject({ source: "upload", people_count: 2, imported_by: "Lisa" });
    expect(result.skipped).toEqual(["Row 4: no name"]);

    const agents = await list();
    expect(agents.directories.map((d) => d.id)).toContain(result.import.id);
    const mine = agents.agents.find((a) => a.id === ida.agent_id)!;
    expect(mine.owner_directory).toEqual({
      full_name: IDA,
      email: `ida.${RUN}@acme.example`,
      chat_handle: "@ida",
      department: "Finance",
      team: "AP",
      manager_name: OLA,
      employment_status: "active",
    });
    expect(agents.agents.find((a) => a.id === stranger.agent_id)!.owner_directory).toBeNull();

    const page: AgentDetail = await (
      await agentRoute.GET(dashboardGet(`/v1/agents/${ida.agent_id}`), params({ id: ida.agent_id }))
    ).json();
    expect(page).toMatchObject({
      directory_loaded: true,
      owner_directory: { department: "Finance" },
    });

    const s = await status();
    expect(s.available).toBe(true);
    expect(s.unmatched_owners).toContainEqual({
      owner_name: `Nobody ${RUN}`,
      agents: 1,
      source: "upload",
    });

    // The request Runa sent the owner carries their contact, ready to email.
    const reqs: RequestListResponse = await (
      await requestsRoute.GET(dashboardGet("/v1/requests?include_fixtures=false"))
    ).json();
    const r = reqs.requests.find((x) => x.agent.id === ida.agent_id)!;
    expect(r.owner_directory?.email).toBe(`ida.${RUN}@acme.example`);

    // Columns Runa doesn't use are never stored.
    const salary = await sql()`select count(*)::int as n from directory_people
      where import_id = ${result.import.id} and (full_name = '123' or department = '123')`;
    expect(salary[0]!.n).toBe(0);
  });

  it("replaces the directory with a newer upload, and marks leavers", async () => {
    const ida = await register(IDA);
    expect((await upload(`name,department,status\n${IDA},Legal,left\n`)).status).toBe(201);
    const mine = (await list()).agents.find((a) => a.id === ida.agent_id)!;
    expect(mine.owner_directory).toMatchObject({
      department: "Legal",
      employment_status: "left",
      email: null,
    });

    expect((await upload(`name,department\nSomeone Else ${RUN},IT\n`)).status).toBe(201);
    const after = (await list()).agents.find((a) => a.id === ida.agent_id)!;
    expect(after.owner_directory).toBeNull();
  });
});
