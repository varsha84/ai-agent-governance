/**
 * The EU AI Act level Runa suggests for an agent (ADR 0028). The AI Act classes a system by what it is
 * used for, so this reads the declared purpose and business process, plus whether the agent's tools
 * write to people. It is a suggestion for a person to confirm, never a legal classification, and it
 * uses the purpose dimension of the Risk levels page (context/domain/risk-levels.md) only.
 */
import { classifyTool, mcpToolName } from "./classify";
import type { AgentListItem, AiActConfirmation } from "./read-api";

export type AiActLevel = "unacceptable" | "high" | "limited" | "minimal";

export const AI_ACT_LEVELS: AiActLevel[] = ["unacceptable", "high", "limited", "minimal"];

export interface AiActSuggestion {
  level: AiActLevel;
  /** One line a person can check: what in the purpose or tools set the level. */
  basis: string;
}

type Rule = { pattern: RegExp; basis: string };

/** Art 5 prohibited practices. */
const PROHIBITED: Rule[] = [
  {
    pattern: /emotion (recognition|detection)|detects? emotions?/i,
    basis: "emotion recognition (Art 5)",
  },
  { pattern: /social scor/i, basis: "social scoring (Art 5)" },
  { pattern: /manipulat/i, basis: "manipulation (Art 5)" },
  { pattern: /biometric categori[sz]/i, basis: "biometric categorisation (Art 5)" },
];

/** Annex III use cases an agent could plausibly be pointed at. */
const ANNEX_III: Rule[] = [
  {
    pattern: /applicants?|candidates?|recruit|hiring|\bcvs?\b|job profile|shortlist/i,
    basis: "screens job applicants (Annex III point 4, employment)",
  },
  {
    pattern: /performance (review|monitoring|rating)|promotion|task allocation|allocates tasks/i,
    basis: "manages workers (Annex III point 4, employment)",
  },
  {
    pattern: /credit ?worth|credit scor|loan applica/i,
    basis: "credit scoring (Annex III point 5(b))",
  },
  {
    pattern: /(life|health) insurance|insurance (pricing|premium|risk)/i,
    basis: "insurance pricing (Annex III point 5(c))",
  },
  {
    pattern: /benefit eligibility|public benefits|social security/i,
    basis: "access to public benefits (Annex III point 5(a))",
  },
  {
    pattern: /admission|grades? (students|exams)|proctor/i,
    basis: "education and exams (Annex III point 3)",
  },
  {
    pattern: /critical infrastructure|safety component/i,
    basis: "critical infrastructure (Annex III point 2)",
  },
];

/** Art 50: the agent talks or writes to people. */
const PEOPLE_PURPOSE = /\b(answers|replies to|sends|publishes|emails)\b/i;
const PEOPLE_TOOL = /send|reply|publish|post_message|create_post|draft_email|chat/i;

/**
 * Suggests the level. `tools` are the agent's configured connector tools, by server.
 * The first matching rule wins, from most to least severe.
 */
export function suggestAiActLevel(input: {
  purpose: string | null;
  business_process: string | null;
  connectors: { server: string; tools: string[] }[];
}): AiActSuggestion {
  const text = [input.purpose, input.business_process].filter(Boolean).join(". ");
  const hit = (rules: Rule[]) => rules.find((r) => r.pattern.test(text));

  const banned = hit(PROHIBITED);
  if (banned) return { level: "unacceptable", basis: `Purpose suggests ${banned.basis}.` };

  const annex = hit(ANNEX_III);
  if (annex) return { level: "high", basis: `Purpose: ${annex.basis}.` };

  const peopleTool = input.connectors
    .flatMap((c) => c.tools.map((t) => ({ server: c.server, tool: t })))
    .find(
      ({ server, tool }) =>
        PEOPLE_TOOL.test(tool) &&
        classifyTool(mcpToolName(server, tool)).tool_class === "external_write",
    );
  if (peopleTool)
    return {
      level: "limited",
      basis: `Writes to people with ${peopleTool.tool} (Art 50 transparency).`,
    };
  if (PEOPLE_PURPOSE.test(text))
    return { level: "limited", basis: "Purpose: talks or writes to people (Art 50 transparency)." };

  if (!text)
    return {
      level: "minimal",
      basis: "No purpose declared: minimal until one is (Art 4 literacy).",
    };
  return {
    level: "minimal",
    basis: "No Annex III use and no output to people found (Art 4 literacy).",
  };
}

/**
 * The agent's AI Act fields (ADR 0029): a person's confirmed level wins over the suggestion, and a
 * suggestion that changed since they decided asks for a re-review.
 */
export function aiActFields(
  suggestion: AiActSuggestion,
  confirmed: AiActConfirmation | null,
): Pick<
  AgentListItem,
  "ai_act_level" | "ai_act_suggested" | "ai_act_basis" | "ai_act_confirmed" | "ai_act_review"
> {
  return {
    ai_act_level: confirmed?.level ?? suggestion.level,
    ai_act_suggested: suggestion.level,
    ai_act_basis: suggestion.basis,
    ai_act_confirmed: confirmed,
    ai_act_review: confirmed !== null && confirmed.suggested_level !== suggestion.level,
  };
}
