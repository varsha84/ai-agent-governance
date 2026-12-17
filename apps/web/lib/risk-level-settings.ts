/**
 * ADR 0027: the governance team's changes to the Risk levels table. The defaults live in risk-levels.ts;
 * a change moves one row to another level, and "default" puts it back. Every change is stored
 * append-only with who made it, so the history is the audit trail.
 */
/** As for action levels and the other governance changes. */
const MAX_CHANGED_BY_LENGTH = 80;
import { insertRiskLevelSetting, riskLevelSettings } from "./repository";
import {
  RISK_ITEM_KEYS,
  isRiskLevel,
  riskItemViews,
  type RiskItemView,
  type RiskLevelUpdateRequest,
} from "./risk-levels";

export async function riskLevelList(): Promise<RiskItemView[]> {
  return riskItemViews(await riskLevelSettings());
}

export function validateRiskLevelUpdate(
  body: unknown,
): { ok: true; value: RiskLevelUpdateRequest } | { ok: false; error: string } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Body must be a JSON object" };
  }
  const b = body as Record<string, unknown>;
  if (typeof b.key !== "string" || !RISK_ITEM_KEYS.includes(b.key)) {
    return { ok: false, error: "`key` must be one of the Risk levels rows" };
  }
  if (b.level !== "default" && !isRiskLevel(b.level)) {
    return {
      ok: false,
      error: "`level` must be one of unacceptable, high, limited, minimal, default",
    };
  }
  if (typeof b.changed_by !== "string" || b.changed_by.trim() === "") {
    return { ok: false, error: "`changed_by` must name who made the change" };
  }
  if (b.changed_by.trim().length > MAX_CHANGED_BY_LENGTH) {
    return {
      ok: false,
      error: `\`changed_by\` must be at most ${MAX_CHANGED_BY_LENGTH} characters`,
    };
  }
  return {
    ok: true,
    value: {
      key: b.key,
      level: b.level as RiskLevelUpdateRequest["level"],
      changed_by: b.changed_by.trim(),
    },
  };
}

/** Store the change, then read the row back as the table shows it. */
export async function updateRiskLevel(update: RiskLevelUpdateRequest): Promise<RiskItemView> {
  await insertRiskLevelSetting({
    item_key: update.key,
    level: update.level,
    changed_by: update.changed_by,
  });
  return (await riskLevelList()).find((i) => i.key === update.key)!;
}
