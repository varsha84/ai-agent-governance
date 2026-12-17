/** ADR 0009 (Bash program names) and ADR 0012 (configuration header): pure parsing, no database. */
import { describe, expect, it } from "vitest";
import { bashPrograms, extractHookMetadata, parseConfigHeader } from "@/lib/claude-code-adapter";
import { validateRegistration } from "@/lib/validation";
import { registration } from "./helpers";

const CANARY = "CANARY-7f3a";

describe("bashPrograms (ADR 0009)", () => {
  it.each([
    ["gh pr list", ["gh"]],
    ["cd repo && gh pr list | jq .", ["cd", "gh", "jq"]],
    ["sudo -u postgres psql -c 'select 1'", ["psql"]],
    ["FOO=1 BAR=2 /usr/local/bin/aws s3 ls", ["aws"]],
    ["npm test 2>&1 | tail -5", ["npm", "tail"]],
    ["echo $(date) ; ls", ["echo", "date", "ls"]],
    ["for f in *.md; do wc -l $f; done", ["wc"]],
    ["if grep -q x f; then echo ok; fi", ["grep", "echo"]],
    ["", []],
  ])("%s", (command, expected) => {
    expect(bashPrograms(command)).toEqual(expected);
  });

  it("never keeps arguments, quoted text or content", () => {
    const programs = bashPrograms(
      `curl -X POST https://example.com -d "${CANARY} && rm -rf /" ; echo '${CANARY}; secret'`,
    );
    expect(programs).toEqual(["curl", "echo"]);
    expect(JSON.stringify(programs)).not.toContain(CANARY);
  });

  it("ignores non-strings and caps the list", () => {
    expect(bashPrograms(undefined)).toEqual([]);
    expect(bashPrograms({ command: "ls" })).toEqual([]);
    const many = Array.from({ length: 30 }, (_, i) => `p${i}`).join(" ; ");
    expect(bashPrograms(many)).toHaveLength(10);
  });

  it("extractHookMetadata keeps programs for Bash only", () => {
    const base = { hook_event_name: "PostToolUse", session_id: "s1", tool_use_id: "t1" };
    const bash = extractHookMetadata({
      ...base,
      tool_name: "Bash",
      tool_input: { command: `gh issue create --body "${CANARY}"` },
    });
    expect(bash?.programs).toEqual(["gh"]);
    expect(JSON.stringify(bash)).not.toContain(CANARY);
    const write = extractHookMetadata({
      ...base,
      tool_name: "Write",
      tool_input: { command: "gh pr list" },
    });
    expect(write?.programs).toEqual([]);
  });
});

describe("parseConfigHeader (ADR 0012)", () => {
  it("keeps known keys with hex hashes, '-' for a missing file", () => {
    expect(
      parseConfigHeader("claude_md=0123456789abcdef;settings=-;mcp_json=ABCDEF0123456789"),
    ).toEqual({ claude_md: "0123456789abcdef", settings: null, mcp_json: "abcdef0123456789" });
  });

  it("drops unknown keys, free text and short hashes", () => {
    expect(
      parseConfigHeader(`evil=0123456789abcdef;claude_md=${CANARY};settings=abc;skills_dir=-`),
    ).toEqual({ skills_dir: null });
    expect(parseConfigHeader("__proto__=0123456789abcdef")).toBeNull();
    expect(parseConfigHeader("")).toBeNull();
    expect(parseConfigHeader(null)).toBeNull();
    expect(parseConfigHeader("x".repeat(2001))).toBeNull();
  });
});

describe("business process (ADR 0009)", () => {
  it("is optional, trimmed and length-limited", () => {
    const ok = validateRegistration(
      registration({ business_process: "  Finance: accounts payable  " }),
    );
    expect(ok.ok && ok.value.business_process).toBe("Finance: accounts payable");
    const none = validateRegistration(registration());
    expect(none.ok && none.value.business_process).toBeNull();
    expect(validateRegistration(registration({ business_process: "x".repeat(201) })).ok).toBe(
      false,
    );
  });
});
