import { describe, expect, it } from "vitest";
import { validateRiskLevelUpdate } from "@/lib/risk-level-settings";
import {
  RISK_DIMENSIONS,
  RISK_ITEM_KEYS,
  RISK_LEVEL_ORDER,
  RISK_LEVELS,
  riskItemViews,
} from "@/lib/risk-levels";

const all = RISK_DIMENSIONS.flatMap((d) => d.items.map((i) => ({ ...i, dimension: d.id })));
const find = (label: string) => all.find((i) => i.label === label);

describe("risk levels checklist (context/domain/risk-levels.md)", () => {
  it("uses the AI Act's four levels, most severe first", () => {
    expect(RISK_LEVELS.map((l) => l.level)).toEqual(RISK_LEVEL_ORDER);
    expect(RISK_LEVELS.map((l) => l.name)).toEqual(["Unacceptable", "High", "Limited", "Minimal"]);
  });

  it("covers the five agreed dimensions", () => {
    expect(RISK_DIMENSIONS.map((d) => d.id)).toEqual([
      "actions",
      "permissions",
      "trigger",
      "purpose",
      "data",
    ]);
  });

  it("ticks exactly one level per row, lists rows most severe first, and cites a source", () => {
    const labels = all.map((i) => i.label);
    expect(new Set(labels).size).toBe(labels.length);
    for (const d of RISK_DIMENSIONS) {
      const ranks = d.items.map((i) => RISK_LEVEL_ORDER.indexOf(i.level));
      expect(ranks, d.id).toEqual([...ranks].sort((a, b) => a - b));
      expect(
        ranks.every((r) => r >= 0),
        d.id,
      ).toBe(true);
      for (const i of d.items) expect(i.source.length, i.label).toBeGreaterThan(0);
    }
  });

  it("puts the obvious examples where expected", () => {
    expect(find("Deletes data or records")?.level).toBe("high");
    expect(find("Only reads")?.level).toBe("minimal");
  });

  it("uses Unacceptable only for purpose (AI Act Art 5 bans uses, not tools)", () => {
    const banned = [
      ...new Set(all.filter((i) => i.level === "unacceptable").map((i) => i.dimension)),
    ];
    expect(banned).toEqual(["purpose"]);
  });

  it("stays short: the key checks only", () => {
    expect(all.length).toBeLessThanOrEqual(16);
    for (const d of RISK_DIMENSIONS) expect(d.items.length, d.id).toBeLessThanOrEqual(4);
  });
});

describe("riskItemViews: defaults plus the company's changes (ADR 0027)", () => {
  const at = (m: number) => new Date(Date.UTC(2026, 10, 22, 9, m)).toISOString();

  it("shows every row at its default when nothing was changed", () => {
    const views = riskItemViews([]);
    expect(views.map((v) => v.key)).toEqual(RISK_ITEM_KEYS);
    expect(views.every((v) => !v.overridden && v.level === v.default_level)).toBe(true);
  });

  it("applies the latest change per row, whatever order the rows come in", () => {
    const views = riskItemViews([
      { item_key: "actions.local_write", level: "minimal", changed_by: "Ana", changed_at: at(2) },
      { item_key: "actions.local_write", level: "high", changed_by: "Bo", changed_at: at(1) },
    ]);
    const row = views.find((v) => v.key === "actions.local_write")!;
    expect(row).toMatchObject({
      level: "minimal",
      default_level: "limited",
      overridden: true,
      changed_by: "Ana",
    });
  });

  it("treats a reset, or a change to the default level, as not overridden but keeps who did it", () => {
    for (const level of ["default", "limited"]) {
      const row = riskItemViews([
        { item_key: "actions.local_write", level: "high", changed_by: "Bo", changed_at: at(1) },
        { item_key: "actions.local_write", level, changed_by: "Ana", changed_at: at(2) },
      ]).find((v) => v.key === "actions.local_write")!;
      expect(row).toMatchObject({ level: "limited", overridden: false, changed_by: "Ana" });
    }
  });

  it("ignores rows for keys that no longer exist", () => {
    const views = riskItemViews([
      { item_key: "actions.gone", level: "high", changed_by: "Ana", changed_at: at(1) },
    ]);
    expect(views).toHaveLength(RISK_ITEM_KEYS.length);
    expect(views.some((v) => v.overridden)).toBe(false);
  });
});

describe("validateRiskLevelUpdate", () => {
  it("accepts a known row, a level or default, and a name", () => {
    expect(
      validateRiskLevelUpdate({ key: "actions.delete", level: "limited", changed_by: " Ana " }),
    ).toEqual({
      ok: true,
      value: { key: "actions.delete", level: "limited", changed_by: "Ana" },
    });
    expect(
      validateRiskLevelUpdate({ key: "actions.delete", level: "default", changed_by: "Ana" }).ok,
    ).toBe(true);
  });

  it.each([
    [null],
    [[]],
    [{ key: "actions.nope", level: "high", changed_by: "Ana" }],
    [{ key: "actions.delete", level: "critical", changed_by: "Ana" }],
    [{ key: "actions.delete", level: "high", changed_by: "  " }],
    [{ key: "actions.delete", level: "high", changed_by: "x".repeat(81) }],
  ])("rejects %j", (body) => {
    expect(validateRiskLevelUpdate(body).ok).toBe(false);
  });
});

it("every row has a unique, well-formed key the database accepts", () => {
  expect(new Set(RISK_ITEM_KEYS).size).toBe(RISK_ITEM_KEYS.length);
  for (const k of RISK_ITEM_KEYS) expect(k).toMatch(/^[a-z_]+\.[a-z_]+$/);
});
