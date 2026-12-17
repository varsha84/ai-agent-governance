/**
 * Risk levels: the checklist the Risk levels section of Setup → Frameworks shows. Keep in step with
 * context/domain/risk-levels.md (the agreed definition) and risk-tiers-by-article.md (the articles).
 *
 * These are the defaults. The governance team can move a row to another level to match internal
 * policy (ADR 0027): GET/PUT /v1/risk-levels, stored append-only in `risk_level_settings`.
 * Client-safe: no server imports.
 */

export type RiskLevel = "unacceptable" | "high" | "limited" | "minimal";

export const RISK_LEVEL_ORDER: RiskLevel[] = ["unacceptable", "high", "limited", "minimal"];

export interface RiskLevelDefinition {
  level: RiskLevel;
  name: string;
  /** What Runa requires of an agent at this level, in a few words. */
  handling: string;
}

/** The EU AI Act's four names (ADR 0027). */
export const RISK_LEVELS: RiskLevelDefinition[] = [
  { level: "unacceptable", name: "Unacceptable", handling: "Must not run" },
  { level: "high", name: "High", handling: "A person approves first" },
  { level: "limited", name: "Limited", handling: "Reviewed afterwards" },
  { level: "minimal", name: "Minimal", handling: "Runs freely" },
];

export interface RiskItem {
  /** Stable id, stored with every change. Never rename one: saved changes refer to it. */
  key: string;
  /** A concrete thing an agent does or has, e.g. "Deletes data or records". */
  label: string;
  level: RiskLevel;
  /** The article or guideline behind it, shown on hover. */
  source: string;
}

export interface RiskDimension {
  id: "actions" | "permissions" | "trigger" | "purpose" | "data";
  name: string;
  items: RiskItem[];
}

export const RISK_DIMENSIONS: RiskDimension[] = [
  {
    id: "actions",
    name: "Tools and actions",
    items: [
      {
        key: "actions.delete",
        label: "Deletes data or records",
        level: "high",
        source: "Action level high (ADR 0011); OWASP ASI02",
      },
      {
        key: "actions.send_external",
        label: "Sends email or messages outside the company",
        level: "high",
        source: "Action level high (ADR 0011); OWASP ASI02",
      },
      {
        key: "actions.local_write",
        label: "Changes files or runs commands",
        level: "limited",
        source: "Action level medium (ADR 0011)",
      },
      {
        key: "actions.read_only",
        label: "Only reads",
        level: "minimal",
        source: "Action level low (ADR 0011)",
      },
    ],
  },
  {
    id: "permissions",
    name: "Permission level",
    items: [
      {
        key: "permissions.unattended",
        label: "Acts without asking first",
        level: "high",
        source: "AI Act Art 14, 26(2); GDPR Art 22",
      },
      {
        key: "permissions.asks_first",
        label: "Asks before every change",
        level: "minimal",
        source: "AI Act Art 14",
      },
    ],
  },
  {
    id: "trigger",
    name: "Trigger",
    items: [
      {
        key: "trigger.external_input",
        label: "Started by outside input: email, webhook or another agent",
        level: "high",
        source: "OWASP ASI01, ASI07; AI Act Art 15",
      },
      {
        key: "trigger.schedule",
        label: "Runs on a schedule",
        level: "limited",
        source: "AI Act Art 14",
      },
      {
        key: "trigger.person",
        label: "Started by a person",
        level: "minimal",
        source: "AI Act Art 14",
      },
    ],
  },
  {
    id: "purpose",
    name: "Purpose",
    items: [
      {
        key: "purpose.prohibited",
        label: "Emotion recognition at work, or social scoring",
        level: "unacceptable",
        source: "AI Act Art 5(1)(c), (f)",
      },
      {
        key: "purpose.decides_about_people",
        label: "Decides about people: hiring, credit, insurance",
        level: "high",
        source: "AI Act Annex III points 4, 5(b), 5(c)",
      },
      {
        key: "purpose.talks_to_customers",
        label: "Talks to customers",
        level: "limited",
        source: "AI Act Art 50(1)",
      },
    ],
  },
  {
    id: "data",
    name: "Data and systems",
    items: [
      {
        key: "data.sensitive",
        label: "Health, biometric or financial data",
        level: "high",
        source: "GDPR Art 9, 35(3)(b); DORA Art 3(22)",
      },
      {
        key: "data.personal",
        label: "Customer or staff personal data",
        level: "limited",
        source: "GDPR Art 30(5), 32",
      },
      {
        key: "data.non_personal",
        label: "No personal data",
        level: "minimal",
        source: "GDPR Art 25",
      },
    ],
  },
];

export const RISK_ITEM_KEYS: string[] = RISK_DIMENSIONS.flatMap((d) => d.items.map((i) => i.key));

export function isRiskLevel(value: unknown): value is RiskLevel {
  return typeof value === "string" && (RISK_LEVEL_ORDER as string[]).includes(value);
}

// ---------- API (ADR 0027) ----------

/** One row as GET /v1/risk-levels returns it: the level in force and who last changed it. */
export interface RiskItemView {
  key: string;
  level: RiskLevel;
  default_level: RiskLevel;
  /** True when the governance team moved it away from the default. */
  overridden: boolean;
  changed_by: string | null;
  changed_at: string | null;
}

export interface RiskLevelListResponse {
  items: RiskItemView[];
}

/** PUT /v1/risk-levels: "default" puts the row back at its default level. */
export interface RiskLevelUpdateRequest {
  key: string;
  level: RiskLevel | "default";
  changed_by: string;
}

export interface RiskLevelUpdateResponse {
  item: RiskItemView;
}

/** A stored change, as the database keeps it: the latest one per row is in force. */
export interface RiskLevelSetting {
  item_key: string;
  level: string;
  changed_by: string;
  changed_at: string;
}

const DEFAULTS = new Map<string, RiskLevel>(
  RISK_DIMENSIONS.flatMap((d) => d.items.map((i) => [i.key, i.level] as const)),
);

/**
 * Every row with the level in force: its default, unless the latest stored change moved it. A change
 * back to the default (or to "default") shows as not overridden but keeps who made it.
 */
export function riskItemViews(settings: RiskLevelSetting[]): RiskItemView[] {
  const latest = new Map<string, RiskLevelSetting>();
  for (const s of settings) {
    const prev = latest.get(s.item_key);
    if (!prev || prev.changed_at <= s.changed_at) latest.set(s.item_key, s);
  }
  return RISK_ITEM_KEYS.map((key) => {
    const default_level = DEFAULTS.get(key)!;
    const own = latest.get(key);
    const moved = own && isRiskLevel(own.level) && own.level !== default_level ? own.level : null;
    return {
      key,
      default_level,
      level: moved ?? default_level,
      overridden: moved !== null,
      changed_by: own?.changed_by ?? null,
      changed_at: own?.changed_at ?? null,
    };
  });
}
