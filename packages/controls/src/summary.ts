/**
 * The SessionStart feedback text (F23; ingestion.md, "Feedback channel security").
 * Whatever this returns lands in the agent's context, so: fixed templates only, informs and never
 * instructs, at most 1,500 characters.
 */
import { policyTitle } from "./policies";
import type { PolicyResult } from "./types";

export const SUMMARY_MAX_CHARS = 1500;

/** The agent name is the only user-typed text allowed in: one line, short. */
function cleanName(name: string): string {
  const printable = [...name].map((ch) => (ch < " " || ch === "\u007f" ? " " : ch)).join("");
  const one = printable.replace(/\s+/g, " ").trim();
  return (one.length > 80 ? `${one.slice(0, 79)}…` : one) || "this agent";
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function sessionStartSummary(
  agentName: string,
  results: PolicyResult[],
  agentUrl: string,
): string {
  const failing = results.filter((r) => r.status === "fail");
  if (failing.length === 0) return "";

  const count =
    failing.length === 1 ? "1 open policy issue" : `${failing.length} open policy issues`;
  const header = `Runa: ${count} for ${cleanName(agentName)}.`;
  const footer = `Details: ${oneLine(agentUrl)}`;
  const issue = (r: PolicyResult) =>
    `- ${r.control_id} ${policyTitle(r.control_id)}: ${oneLine(r.reason)}`;

  const full = [
    header,
    ...failing.flatMap((r) =>
      r.fix_prompt
        ? [issue(r), `  Suggested fix you can ask for: "${oneLine(r.fix_prompt)}"`]
        : [issue(r)],
    ),
    footer,
  ].join("\n");
  if (full.length <= SUMMARY_MAX_CHARS) return full;

  // Too long: drop the fix prompts and point to the agent page instead.
  const lines = failing.map(issue);
  const build = (ls: string[], more: number) =>
    [
      header,
      ...ls,
      ...(more > 0 ? [`- and ${more} more`] : []),
      "Suggested fixes are on the agent's Runa page.",
      footer,
    ].join("\n");
  for (let keep = lines.length; keep >= 0; keep--) {
    const text = build(lines.slice(0, keep), lines.length - keep);
    if (text.length <= SUMMARY_MAX_CHARS) return text;
  }
  return build([], lines.length).slice(0, SUMMARY_MAX_CHARS);
}
