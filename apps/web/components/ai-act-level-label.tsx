import type { AiActLevel } from "@trappetarn/controls";
import { cx } from "./ui";

const NAME: Record<AiActLevel, string> = {
  unacceptable: "Unacceptable risk",
  high: "High risk",
  limited: "Limited risk",
  minimal: "Minimal risk",
};

const TONE: Record<AiActLevel, string> = {
  unacceptable: "bad",
  high: "bad",
  limited: "wait",
  minimal: "mut",
};

/** An agent's EU AI Act level (ADR 0029): a coloured dot and the level's name, e.g. "High risk". */
export function AiActLevelLabel({ level }: { level: AiActLevel }) {
  return <span className={cx("st", TONE[level])}>{NAME[level]}</span>;
}
