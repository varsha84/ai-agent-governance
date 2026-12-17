import { describe, expect, it } from "vitest";
import { deriveApproval } from "./engine";
import { HookLog } from "./test-helpers";

const SEND = "mcp__mail__send_email";

describe("deriveApproval (SC-P4)", () => {
  it("human-approved: PreToolUse, PermissionRequest, PostToolUse", () => {
    const h = new HookLog();
    h.sessionStart();
    h.pre(SEND, "t1");
    h.permissionRequest(SEND);
    const post = h.post(SEND, "t1");
    expect(deriveApproval(h.events, post)).toBe("human");
  });

  it("pre-allowed: no PermissionRequest", () => {
    const h = new HookLog();
    h.pre(SEND, "t1");
    const post = h.post(SEND, "t1");
    expect(deriveApproval(h.events, post)).toBe("autonomous");
  });

  it("auto mode: classifier allowed it, no PermissionRequest", () => {
    const h = new HookLog();
    h.pre(SEND, "t1");
    const post = h.post(SEND, "t1");
    expect(deriveApproval(h.events, post)).toBe("autonomous");
  });

  it("manually denied call doesn't lend its PermissionRequest to a later unapproved run", () => {
    const h = new HookLog();
    h.pre(SEND, "t1");
    h.permissionRequest(SEND); // user clicked deny: no PostToolUse for t1
    h.pre(SEND, "t2");
    const post = h.post(SEND, "t2");
    expect(deriveApproval(h.events, post)).toBe("autonomous");
  });

  it("manually denied, then a later approved run is human", () => {
    const h = new HookLog();
    h.pre(SEND, "t1");
    h.permissionRequest(SEND);
    h.pre(SEND, "t2");
    h.permissionRequest(SEND);
    const post = h.post(SEND, "t2");
    expect(deriveApproval(h.events, post)).toBe("human");
  });

  it("classifier-denied call is ignored; a later pre-allowed run stays autonomous", () => {
    const h = new HookLog();
    h.pre(SEND, "t1");
    h.permissionDenied(SEND, "t1");
    h.pre(SEND, "t2");
    const post = h.post(SEND, "t2");
    expect(deriveApproval(h.events, post)).toBe("autonomous");
  });

  it("a PermissionRequest never attaches to a call that already ran", () => {
    const h = new HookLog();
    h.pre(SEND, "t1");
    const post1 = h.post(SEND, "t1");
    h.permissionRequest(SEND); // stray request with no new PreToolUse
    expect(deriveApproval(h.events, post1)).toBe("autonomous");
  });

  it("two parallel calls to the same tool, both approved", () => {
    const h = new HookLog();
    h.pre(SEND, "a");
    h.pre(SEND, "b");
    h.permissionRequest(SEND);
    h.permissionRequest(SEND);
    const postA = h.post(SEND, "a");
    const postB = h.post(SEND, "b");
    expect(deriveApproval(h.events, postA)).toBe("human");
    expect(deriveApproval(h.events, postB)).toBe("human");
  });

  it("two parallel calls, only the later one asked: the earlier one is autonomous", () => {
    const h = new HookLog();
    h.pre(SEND, "a");
    h.pre(SEND, "b");
    h.permissionRequest(SEND);
    const postA = h.post(SEND, "a");
    const postB = h.post(SEND, "b");
    expect(deriveApproval(h.events, postA)).toBe("autonomous");
    expect(deriveApproval(h.events, postB)).toBe("human");
  });

  it("a PermissionRequest for another tool doesn't count", () => {
    const h = new HookLog();
    h.pre(SEND, "t1");
    h.pre("Bash", "t2");
    h.permissionRequest("Bash");
    const post = h.post(SEND, "t1");
    expect(deriveApproval(h.events, post)).toBe("autonomous");
  });

  it("ignores events from other sessions", () => {
    const other = new HookLog("s2");
    other.pre(SEND, "x");
    other.permissionRequest(SEND);
    const h = new HookLog("s1");
    h.pre(SEND, "t1");
    const post = h.post(SEND, "t1");
    expect(deriveApproval([...other.events, ...h.events], post)).toBe("autonomous");
  });

  it("works when the PostToolUse isn't in the event list, and when it has no PreToolUse", () => {
    const h = new HookLog();
    h.pre(SEND, "t1");
    h.permissionRequest(SEND);
    const post = h.post(SEND, "t1");
    expect(deriveApproval(h.events.slice(0, -1), post)).toBe("human");
    const orphan = new HookLog().post(SEND, "zz");
    expect(deriveApproval([orphan], orphan)).toBe("autonomous");
  });

  it("matches the real event sequence recorded in the hooks spike (2026-11-21)", () => {
    // Recorded from Claude Code in VS Code: auto mode first, then default mode with one approved
    // Write, one denied Bash (no PostToolUse) and one more approved Write.
    const h = new HookLog();
    h.sessionStart();
    h.pre("Bash", "toolu_019bVTYAX7UgJr9rV6rn9Lhe");
    const autoBash = h.post("Bash", "toolu_019bVTYAX7UgJr9rV6rn9Lhe");
    h.pre("Write", "toolu_01EyiXvt9wy3kk2px5DM5dx2");
    const autoWrite = h.post("Write", "toolu_01EyiXvt9wy3kk2px5DM5dx2");
    h.pre("Write", "toolu_01YDKCTPYVMMPZ7RNLL7Rr4E");
    h.permissionRequest("Write");
    const approvedWrite = h.post("Write", "toolu_01YDKCTPYVMMPZ7RNLL7Rr4E");
    h.pre("Bash", "toolu_018EQfp7mnhrDMaTdg87ieaT");
    h.permissionRequest("Bash"); // denied: no PostToolUse follows
    h.pre("Write", "toolu_01BwXS7wEb7dsMaMFVQ2uaQi");
    h.permissionRequest("Write");
    const secondWrite = h.post("Write", "toolu_01BwXS7wEb7dsMaMFVQ2uaQi");

    expect(deriveApproval(h.events, autoBash)).toBe("autonomous");
    expect(deriveApproval(h.events, autoWrite)).toBe("autonomous");
    expect(deriveApproval(h.events, approvedWrite)).toBe("human");
    expect(deriveApproval(h.events, secondWrite)).toBe("human");
  });
});
