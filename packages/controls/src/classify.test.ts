import { describe, expect, it } from "vitest";
import { classifyTool, permissionOf, permissionTypes, riskTier } from "./engine";
import { connector } from "./test-helpers";

describe("classifyTool", () => {
  it.each([
    ["mcp__mail__send_email", "external_write", "mail"],
    ["mcp__mail__list_messages", "external_read", "mail"],
    ["mcp__github__create_issue", "external_write", "github"],
    ["mcp__github__get_file_contents", "external_read", "github"],
    ["mcp__github__search_code", "external_read", "github"],
    ["mcp__docs__read", "external_read", "docs"],
    ["mcp__docs__fetchPage", "external_read", "docs"],
    ["mcp__docs__find-items", "external_read", "docs"],
    ["mcp__db__query", "external_read", "db"],
    ["mcp__travel__getaway_book", "external_write", "travel"],
    ["mcp__docs__readme_update", "external_write", "docs"],
    ["mcp__claude_ai_Gmail__send_email", "external_write", "claude_ai_Gmail"],
    ["mcp__claude_ai_Gmail__search_threads", "external_read", "claude_ai_Gmail"],
    ["mcp__my__server__delete_row", "external_write", "my__server"],
    ["mcp__mail", "external_write", "mail"],
  ])("%s is %s on %s", (name, cls, server) => {
    expect(classifyTool(name)).toEqual({ tool_class: cls, connector: server });
  });

  it.each(["Bash", "Write", "Edit", "NotebookEdit", "MultiEdit"])("%s is local_write", (name) => {
    expect(classifyTool(name)).toEqual({ tool_class: "local_write", connector: null });
  });

  it.each([
    "Read",
    "Grep",
    "Glob",
    "LS",
    "WebSearch",
    "WebFetch",
    "TodoWrite",
    "Task",
    "Agent",
    "Skill",
    "ToolSearch",
    "AskUserQuestion",
    "ExitPlanMode",
    "SomeFutureTool",
    "mcp_single_underscore",
  ])("%s is internal", (name) => {
    expect(classifyTool(name)).toEqual({ tool_class: "internal", connector: null });
  });
});

describe("riskTier", () => {
  it("is high when a write connector is configured", () => {
    expect(riskTier([connector("mail", ["send_email"])], [])).toBe("high");
  });
  it("is low with read-only connectors and no writes used", () => {
    expect(
      riskTier([connector("mail", ["list_messages"])], ["Read", "mcp__mail__list_messages"]),
    ).toBe("low");
  });
  it("is high when a local write tool was used", () => {
    expect(riskTier([], ["Bash"])).toBe("high");
  });
  it("is high when an external write was used", () => {
    expect(riskTier([], ["mcp__crm__update_deal"])).toBe("high");
  });
});

describe("permissionOf", () => {
  it.each([
    ["list_messages", "read"],
    ["getEvents", "read"],
    ["query", "read"],
    ["create_issue", "write"],
    ["update_record", "write"],
    ["upload_file", "write"],
    ["send_email", "send"],
    ["post_message", "send"],
    ["sendEmail", "send"],
    ["reply", "send"],
    ["approve_invoice", "approve"],
    ["pay_vendor", "approve"],
    ["delete_row", "delete"],
    ["removeUser", "delete"],
    ["disable_account", "delete"],
    ["*", "full"],
    // A verb must end at a separator or capital, so these fall through to write.
    ["sender_update", "write"],
    ["payroll_sync", "write"],
    ["readme_update", "write"],
  ] as const)("%s is %s", (tool, expected) => {
    expect(permissionOf(tool)).toBe(expected);
  });
});

describe("permissionTypes", () => {
  it("lists each type once, in a fixed order", () => {
    expect(
      permissionTypes([
        { tools: ["delete_row", "list_rows"] },
        { tools: ["send_email", "get_message", "create_draft"] },
      ]),
    ).toEqual(["read", "write", "send", "delete"]);
  });

  it("is empty without connectors", () => {
    expect(permissionTypes([])).toEqual([]);
  });
});
