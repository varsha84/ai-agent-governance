import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONFIG_HASH_SCRIPT } from "@/lib/hook-settings";

// The Claude plugin's hook script (plugins/runa/scripts/report.sh), run as Claude Code runs it:
// the hook event on stdin, CLAUDE_PROJECT_DIR set to the folder.
const SCRIPT = path.resolve(import.meta.dirname, "../../../plugins/runa/scripts/report.sh");

type Received = {
  url?: string;
  method?: string;
  auth?: string;
  authorization?: string;
  config?: string;
  folder?: string;
  folderName?: string;
  body: string;
};

let server: Server;
let host: string;
let received: Received[] = [];
let reply = "";
let root: string;

function readAll(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => resolve(data));
  });
}

beforeAll(async () => {
  server = createServer(async (req, res) => {
    received.push({
      url: req.url,
      method: req.method,
      auth: req.headers["x-runa-token"] as string | undefined,
      authorization: req.headers.authorization,
      config: req.headers["x-runa-config"] as string | undefined,
      folder: req.headers["x-runa-folder"] as string | undefined,
      folderName: req.headers["x-runa-folder-name"] as string | undefined,
      body: await readAll(req),
    });
    res.writeHead(200, { "Content-Type": "text/plain" }).end(reply);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  root = mkdtempSync(path.join(tmpdir(), "runa-plugin-"));
});

afterAll(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  received = [];
  reply = "";
  runaHome = mkdtempSync(path.join(tmpdir(), "runa-home-"));
});

function folder(name: string, files: Record<string, string>): string {
  const dir = path.join(root, name);
  mkdirSync(path.join(dir, ".claude"), { recursive: true });
  for (const [file, text] of Object.entries(files)) writeFileSync(path.join(dir, file), text);
  return dir;
}

/** Where ~/.runa/config lives in a test: empty (every-folder reporting off) unless a test sets it up. */
let runaHome = "";

/** Runs the script without blocking the event loop (spawnSync would stop the test server answering). */
function run(dir: string, event: object, arg?: string, extraArgs: string[] = []) {
  return new Promise<{ status: number | null; stdout: string }>((resolve) => {
    const child = spawn("sh", [SCRIPT, ...(arg ? [arg] : []), ...extraArgs], {
      env: { ...process.env, CLAUDE_PROJECT_DIR: dir, RUNA_HOME: runaHome, RUNA_HOST: host },
    });
    let stdout = "";
    child.stdout.on("data", (c) => (stdout += c));
    child.on("close", (status) => resolve({ status, stdout }));
    child.stdin.end(JSON.stringify(event));
  });
}

const config = (h: string) =>
  JSON.stringify({ host: h, agent_id: "a1", token: "tt_TEST" }, null, 2);

describe("Claude plugin hook script", () => {
  it("is valid POSIX sh", () => {
    expect(spawnSync("sh", ["-n", SCRIPT]).status).toBe(0);
  });

  it("forwards the event from a connected folder with the folder's token, printing nothing", async () => {
    const dir = folder("connected", { ".claude/runa.json": config(host) });
    const event = { hook_event_name: "PreToolUse", session_id: "s1", tool_name: "Read" };
    reply = "should not be printed";
    const r = await run(dir, event);
    expect(r).toEqual({ status: 0, stdout: "" });
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      url: "/v1/events",
      auth: "tt_TEST",
      authorization: undefined,
    });
    expect(JSON.parse(received[0].body)).toEqual(event);
  });

  it("prints the server's reply for SessionStart, so it reaches Claude", async () => {
    const dir = folder("session", { ".claude/runa.json": config(`${host}/`) });
    reply = "Runa: 1 open policy issue";
    const r = await run(
      dir,
      { hook_event_name: "SessionStart", session_id: "s1" },
      "session-start",
    );
    expect(r).toEqual({ status: 0, stdout: "Runa: 1 open policy issue" });
    expect(received[0].url).toBe("/v1/events");
  });

  it("sends the same configuration hashes on SessionStart as the per-folder hook (ADR 0012)", async () => {
    const dir = folder("hashed", {
      ".claude/runa.json": config(host),
      "CLAUDE.md": "# Invoice triage\n",
      ".mcp.json": "{}",
    });
    mkdirSync(path.join(dir, ".claude/skills/a"), { recursive: true });
    writeFileSync(path.join(dir, ".claude/skills/a/SKILL.md"), "skill");
    await run(dir, { hook_event_name: "SessionStart", session_id: "s1" }, "session-start");
    const expected = spawnSync("sh", ["-c", `${CONFIG_HASH_SCRIPT}; printf %s "$c"`], {
      env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
      encoding: "utf8",
    }).stdout;
    expect(expected).toMatch(
      /^claude_md=[0-9a-f]{16};.*mcp_json=[0-9a-f]{16};.*skills_dir=[0-9a-f]{16};/,
    );
    expect(received[0].config).toBe(expected);
  });

  it("sends no configuration header on other events", async () => {
    const dir = folder("noheader", { ".claude/runa.json": config(host) });
    await run(dir, { hook_event_name: "PostToolUse", session_id: "s1" });
    expect(received[0].config).toBeUndefined();
  });

  it("does nothing in a folder that isn't connected", async () => {
    const dir = folder("plain", {});
    const r = await run(
      dir,
      { hook_event_name: "SessionStart", session_id: "s1" },
      "session-start",
    );
    expect(r).toEqual({ status: 0, stdout: "" });
    expect(received).toHaveLength(0);
  });

  it("does nothing when the folder still has the per-folder hooks, so events aren't sent twice", async () => {
    const dir = folder("legacy", {
      ".claude/runa.json": config(host),
      ".claude/settings.local.json": JSON.stringify({
        hooks: {
          PreToolUse: [{ hooks: [{ type: "command", command: `curl ${host}/v1/events` }] }],
        },
      }),
    });
    const r = await run(dir, { hook_event_name: "PreToolUse", session_id: "s1" });
    expect(r).toEqual({ status: 0, stdout: "" });
    expect(received).toHaveLength(0);
  });

  it("exits 0 quietly when Runa is unreachable", async () => {
    const dir = folder("down", { ".claude/runa.json": config("http://127.0.0.1:9") });
    const started = Date.now();
    const r = await run(
      dir,
      { hook_event_name: "SessionStart", session_id: "s1" },
      "session-start",
    );
    expect(r).toEqual({ status: 0, stdout: "" });
    expect(Date.now() - started).toBeLessThan(3000);
  });
});

describe("every-folder reporting with a person token (ADR 0016)", () => {
  function optIn(token = "tp_PERSON") {
    writeFileSync(path.join(runaHome, "config"), `host=${host}\ntoken=${token}\n`);
  }

  it("is off by default: a folder that isn't connected still sends nothing", async () => {
    const dir = folder("off", {});
    const r = await run(dir, { hook_event_name: "PreToolUse", session_id: "s1" }, undefined);
    expect(r).toEqual({ status: 0, stdout: "" });
    expect(received).toHaveLength(0);
    const status = await run(dir, {}, "status");
    expect(status.stdout).toContain("every-folder reporting: off");
  });

  it("once opted in, an unconnected folder reports with the person token and a hash of its path", async () => {
    optIn();
    const dir = folder("weekly-report", { "CLAUDE.md": "# Weekly\n" });
    reply = "Runa: this folder isn't registered yet";
    const r = await run(
      dir,
      { hook_event_name: "SessionStart", session_id: "s1" },
      "session-start",
    );
    expect(r).toEqual({ status: 0, stdout: "Runa: this folder isn't registered yet" });
    expect(received[0]).toMatchObject({
      url: "/v1/events",
      auth: "tp_PERSON",
      folderName: "weekly-report",
    });
    expect(received[0].folder).toMatch(/^[0-9a-f]{32}$/);
    // The hash is of the physical path; the path itself is not sent anywhere.
    expect(JSON.stringify(received[0])).not.toContain(root);
    expect(received[0].config).toMatch(/^claude_md=[0-9a-f]{16};/);
  });

  it("the same folder always gets the same key; another folder another one", async () => {
    optIn();
    const a = folder("a", {});
    const b = folder("b", {});
    await run(a, { hook_event_name: "PreToolUse", session_id: "s1" });
    await run(a, { hook_event_name: "PreToolUse", session_id: "s2" });
    await run(b, { hook_event_name: "PreToolUse", session_id: "s3" });
    expect(received[0].folder).toBe(received[1].folder);
    expect(received[2].folder).not.toBe(received[0].folder);
  });

  it("a connected folder keeps its own token, with no folder headers", async () => {
    optIn();
    const dir = folder("both", { ".claude/runa.json": config(host) });
    await run(dir, { hook_event_name: "PreToolUse", session_id: "s1" });
    expect(received[0]).toMatchObject({
      auth: "tt_TEST",
      authorization: undefined,
      folder: undefined,
    });
  });

  it("setup signs up and saves the token for this user only; register sends the folder", async () => {
    const dir = folder("setup", {});
    reply = JSON.stringify({ person_id: "p1", token: "tp_NEWTOKEN" });
    const person = path.join(root, "person.json");
    writeFileSync(person, JSON.stringify({ name: "Ana", team_label: "Team Fjord" }));
    const r = await run(dir, {}, "setup", [person]);
    expect(r.status).toBe(0);
    expect(received[0]).toMatchObject({ url: "/v1/people", method: "POST" });
    expect(JSON.parse(received[0].body)).toEqual({ name: "Ana", team_label: "Team Fjord" });
    const conf = path.join(runaHome, "config");
    expect(readFileSync(conf, "utf8")).toBe(`host=${host}\ntoken=tp_NEWTOKEN\n`);
    expect(statSync(conf).mode & 0o777).toBe(0o600);
    expect((await run(dir, {}, "status")).stdout).toContain("every-folder reporting: on");

    reply = JSON.stringify({ agent_id: "a9", url: `${host}/agents/a9`, results: [] });
    const reg = path.join(root, "reg.json");
    writeFileSync(reg, JSON.stringify({ name: "Setup" }));
    const out = await run(dir, {}, "register", [reg]);
    expect(out.stdout).toContain('"agent_id":"a9"');
    expect(received[1]).toMatchObject({
      url: "/v1/agents/self",
      method: "PUT",
      auth: "tp_NEWTOKEN",
      folderName: "setup",
    });
  });

  it("setup fails clearly when sign-up fails, and saves nothing", async () => {
    const dir = folder("badsetup", {});
    reply = JSON.stringify({ error: "nope" });
    const person = path.join(root, "person-bad.json");
    writeFileSync(person, "{}");
    const r = await run(dir, {}, "setup", [person]);
    expect(r.status).toBe(1);
    expect(existsSync(path.join(runaHome, "config"))).toBe(false);
  });
});
