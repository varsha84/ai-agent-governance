import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import type { RawHookEvent } from "@trappetarn/controls";
import { extractHookMetadata, normalizeHookEvent } from "@/lib/claude-code-adapter";
import { substituteHost } from "@/lib/config";
import { hookSettings } from "@/lib/hook-settings";
import { RateLimiter } from "@/lib/rate-limit";
import { generateToken, hashToken } from "@/lib/tokens";
import { validateRegistration } from "@/lib/validation";
import * as meRoute from "@/app/v1/me/route";
import { dashboardUsername } from "@/lib/dashboard-auth";
import { proxy } from "@/proxy";
import { DASHBOARD_AUTH, registration } from "./helpers";

describe("tokens", () => {
  it("are tt_ + 32 random bytes in base64url, hashed as sha256 hex", () => {
    const token = generateToken();
    expect(token).toMatch(/^tt_[A-Za-z0-9_-]{43}$/);
    expect(generateToken()).not.toBe(token);
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).toBe(hashToken(token));
  });
});

describe("hook settings (ingestion.md)", () => {
  const token = "tt_TESTTOKEN";
  const settings = hookSettings(token);
  const events = [
    "SessionStart",
    "PreToolUse",
    "PermissionRequest",
    "PermissionDenied",
    "PostToolUse",
    "SessionEnd",
  ];

  it("has exactly the six events, matcher * on tool events only, timeout 3", () => {
    expect(Object.keys(settings.hooks).sort()).toEqual([...events].sort());
    for (const name of events) {
      const groups = settings.hooks[name as keyof typeof settings.hooks];
      expect(groups).toHaveLength(1);
      const isToolEvent = !["SessionStart", "SessionEnd"].includes(name);
      expect(groups[0].matcher).toBe(isToolEvent ? "*" : undefined);
      expect("matcher" in groups[0]).toBe(isToolEvent);
      expect(groups[0].hooks).toEqual([
        { type: "command", command: expect.any(String), timeout: 3 },
      ]);
    }
  });

  it("sends with curl that always exits 0 and prints nothing, except SessionStart", () => {
    const post = settings.hooks.PostToolUse[0].hooks[0].command;
    expect(post).toBe(
      'curl -sS --connect-timeout 1 -m 2 -o /dev/null -X POST "https://trappetarn.test/v1/events" ' +
        '-H "X-Runa-Token: tt_TESTTOKEN" -H "Content-Type: application/json" --data-binary @- || true',
    );
    for (const name of events.filter((e) => e !== "SessionStart")) {
      const command = settings.hooks[name as keyof typeof settings.hooks][0].hooks[0].command;
      expect(command).toBe(post);
      expect(command).not.toMatch(/ -f /);
    }
  });

  it("SessionStart adds -f and drops -o /dev/null", () => {
    const start = settings.hooks.SessionStart[0].hooks[0].command;
    expect(start).toContain(" -f ");
    expect(start).not.toContain("-o /dev/null");
    expect(start).toContain('-H "X-Runa-Config: $c"');
    expect(start).toMatch(/--connect-timeout 1 -m 2 /);
    expect(start).toMatch(/\|\| true$/);
    expect(start).toContain('"X-Runa-Token: tt_TESTTOKEN"');
  });
});

describe("registration validation", () => {
  it("requires name and team_label, allows a missing owner", () => {
    expect(validateRegistration(registration({ name: "" })).ok).toBe(false);
    expect(validateRegistration(registration({ team_label: undefined })).ok).toBe(false);
    const ok = validateRegistration(registration({ owner_name: undefined }));
    expect(ok.ok && ok.value.owner_name).toBe(null);
  });

  it("defaults platform to claude_code and rejects unknown platforms", () => {
    const ok = validateRegistration(registration());
    expect(ok.ok && ok.value.platform).toBe("claude_code");
    expect(validateRegistration(registration({ platform: "skynet" })).ok).toBe(false);
  });

  it("rejects wrong types and merges duplicate connectors", () => {
    expect(validateRegistration(registration({ connectors: "mail" })).ok).toBe(false);
    expect(validateRegistration(registration({ show_in_demo: "yes" })).ok).toBe(false);
    expect(validateRegistration([]).ok).toBe(false);
    const merged = validateRegistration(
      registration({
        connectors: [
          { server: "mail", tools: ["a"] },
          { server: "mail", tools: ["b", "a"] },
        ],
      }),
    );
    expect(merged.ok && merged.value.connectors).toEqual([{ server: "mail", tools: ["a", "b"] }]);
  });
});

describe("Claude Code adapter", () => {
  const CANARY = "CANARY-7f3a";

  it("keeps only metadata and the last folder of cwd", () => {
    const meta = extractHookMetadata({
      hook_event_name: "PostToolUse",
      session_id: "s1",
      cwd: "/Users/ana/projects/invoice-triage",
      tool_name: "mcp__mail__send_email",
      tool_use_id: "toolu_1",
      permission_mode: "default",
      transcript_path: `/tmp/${CANARY}.jsonl`,
      tool_input: { body: CANARY },
      tool_response: { text: CANARY },
    });
    expect(meta).toEqual({
      hook_event_name: "PostToolUse",
      session_id: "s1",
      tool_name: "mcp__mail__send_email",
      tool_use_id: "toolu_1",
      permission_mode: "default",
      folder_name: "invoice-triage",
      programs: [],
    });
    expect(JSON.stringify(meta)).not.toContain(CANARY);
  });

  it("rejects bodies that aren't hook events", () => {
    expect(extractHookMetadata(null)).toBeNull();
    expect(extractHookMetadata([1])).toBeNull();
    expect(extractHookMetadata({ session_id: "s" })).toBeNull();
    expect(extractHookMetadata({ hook_event_name: "SessionStart" })).toBeNull();
  });

  function raw(hook_event: string, tool_name: string | null = null): RawHookEvent {
    return {
      id: `id-${hook_event}`,
      agent_id: "a1",
      session_id: "s1",
      hook_event,
      tool_name,
      tool_use_id: tool_name ? "toolu_1" : null,
      permission_mode: null,
      programs: [],
      received_at: "2026-11-21T10:00:00.000Z",
    };
  }

  it("maps each hook event type to its normalized type", () => {
    const base = { agent_id: "a1", session_id: "s1", reported_by: "harness" };
    expect(normalizeHookEvent(raw("SessionStart"), [])).toMatchObject({
      ...base,
      type: "session_start",
      tool_name: null,
    });
    expect(normalizeHookEvent(raw("SessionEnd"), [])).toMatchObject({
      ...base,
      type: "session_end",
      tool_name: null,
    });
    expect(normalizeHookEvent(raw("PermissionRequest", "mcp__mail__send_email"), [])).toMatchObject(
      {
        ...base,
        type: "permission_request",
        tool_name: "mcp__mail__send_email",
        approval: null,
      },
    );
    const post = raw("PostToolUse", "mcp__mail__send_email");
    const run = normalizeHookEvent(post, [raw("PreToolUse", "mcp__mail__send_email"), post]);
    expect(run).toMatchObject({ ...base, type: "tool_run", tool_name: "mcp__mail__send_email" });
    expect(["human", "autonomous"]).toContain(run!.approval);
    expect(run!.tool_class).toEqual(expect.any(String));
  });

  it("keeps PreToolUse, PermissionDenied and unknown events raw only", () => {
    expect(normalizeHookEvent(raw("PreToolUse", "Bash"), [])).toBeNull();
    expect(normalizeHookEvent(raw("PermissionDenied", "Bash"), [])).toBeNull();
    expect(normalizeHookEvent(raw("Stop"), [])).toBeNull();
    expect(normalizeHookEvent(raw("PostToolUse", null), [])).toBeNull();
  });
});

describe("rate limiter", () => {
  it("allows `limit` calls per window", () => {
    const limiter = new RateLimiter(2, 1000);
    expect(limiter.allow("ip", 0)).toBe(true);
    expect(limiter.allow("ip", 1)).toBe(true);
    expect(limiter.allow("ip", 2)).toBe(false);
    expect(limiter.allow("other", 2)).toBe(true);
    expect(limiter.allow("ip", 1000)).toBe(true);
  });
});

describe("host substitution", () => {
  it("fills https://<host> with PUBLIC_BASE_URL and bare <host> with its host", () => {
    expect(substituteHost("Read https://<host>/connect.md on <host>")).toBe(
      "Read https://trappetarn.test/connect.md on trappetarn.test",
    );
  });
});

describe("proxy: dashboard basic auth (SC-S6)", () => {
  function req(path: string, method = "GET", auth?: string) {
    return new NextRequest(`https://trappetarn.test${path}`, {
      method,
      headers: auth ? { Authorization: auth } : {},
    });
  }

  it.each(["/", "/agents/123", "/policies", "/v1/agents", "/v1/agents/123", "/v1/agents/123/runs"])(
    "returns 401 with WWW-Authenticate for %s without the password",
    (path) => {
      const res = proxy(req(path));
      expect(res.status).toBe(401);
      expect(res.headers.get("WWW-Authenticate")).toMatch(/^Basic /);
    },
  );

  it("rejects a wrong password and accepts the right one with any username", () => {
    const wrong = `Basic ${Buffer.from("admin:nope").toString("base64")}`;
    expect(proxy(req("/", "GET", wrong)).status).toBe(401);
    expect(proxy(req("/", "GET", DASHBOARD_AUTH)).status).toBe(200);
  });

  it("lets the agent-facing endpoints through without the password", () => {
    expect(proxy(req("/v1/agents", "POST")).status).toBe(200);
    expect(proxy(req("/v1/agents/self", "PUT")).status).toBe(200);
    expect(proxy(req("/v1/events", "POST")).status).toBe(200);
    expect(proxy(req("/connect.md")).status).toBe(200);
    expect(proxy(req("/v1/agents/123/recheck", "POST")).status).toBe(401);
  });
});

describe("signed-in name from the basic-auth username (ADR 0023)", () => {
  const basic = (user: string, pass = "test-dashboard-password") =>
    `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
  const me = (auth?: string) =>
    meRoute.GET(
      new Request("https://trappetarn.test/v1/me", {
        headers: auth ? { Authorization: auth } : {},
      }),
    );

  it("returns the trimmed username, and null when it was left blank", async () => {
    expect(await (await me(basic("  Lisa Buerger "))).json()).toEqual({ name: "Lisa Buerger" });
    expect(await (await me(basic(""))).json()).toEqual({ name: null });
    expect(await (await me(basic("   "))).json()).toEqual({ name: null });
  });

  it("keeps everything after the first colon as the password", async () => {
    const res = await me(basic("Ana", "test-dashboard-password"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    const colonInPassword = basic("Ana", "test:dashboard-password");
    expect((await me(colonInPassword)).status).toBe(401);
  });

  it("returns 401 without the password or with a wrong one", async () => {
    expect((await me()).status).toBe(401);
    expect((await me(basic("Lisa", "nope"))).status).toBe(401);
  });

  it("is behind the dashboard password in the proxy too", () => {
    expect(proxy(new NextRequest("https://trappetarn.test/v1/me")).status).toBe(401);
  });

  it("caps very long names at 80 characters", () => {
    const req = new Request("https://x.test", {
      headers: { Authorization: basic("x".repeat(200)) },
    });
    expect(dashboardUsername(req)).toHaveLength(80);
  });
});
