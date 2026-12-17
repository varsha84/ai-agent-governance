/**
 * ADR 0027 over the API, against the test database: the governance team moves a Risk levels row, the
 * change is stored append-only with who made it, and "default" puts the row back.
 */
import { expect, it } from "vitest";
import * as riskLevelsRoute from "@/app/v1/risk-levels/route";
import { sql } from "@/lib/db";
import type { RiskItemView, RiskLevelListResponse } from "@/lib/risk-levels";
import { DASHBOARD_AUTH, closeDbAfterAll, dashboardGet, describeDb, jsonRequest } from "./helpers";

closeDbAfterAll();

function put(body: unknown, auth: string | null = DASHBOARD_AUTH) {
  return riskLevelsRoute.PUT(
    jsonRequest("PUT", "/v1/risk-levels", body, auth ? { Authorization: auth } : {}),
  );
}

async function row(key: string): Promise<RiskItemView> {
  const res = await riskLevelsRoute.GET(dashboardGet("/v1/risk-levels"));
  expect(res.status).toBe(200);
  return ((await res.json()) as RiskLevelListResponse).items.find((i) => i.key === key)!;
}

describeDb("Risk levels API (ADR 0027)", () => {
  it("moves a row, records who did it, and resets it to the default", async () => {
    const moved = await put({ key: "actions.local_write", level: "high", changed_by: "Ana" });
    expect(moved.status).toBe(200);
    expect((await moved.json()).item).toMatchObject({
      key: "actions.local_write",
      level: "high",
      default_level: "limited",
      overridden: true,
      changed_by: "Ana",
    });
    expect(await row("actions.local_write")).toMatchObject({ level: "high", overridden: true });

    const reset = await put({ key: "actions.local_write", level: "default", changed_by: "Bo" });
    expect((await reset.json()).item).toMatchObject({
      level: "limited",
      overridden: false,
      changed_by: "Bo",
    });

    // Append-only: both changes are kept, newest last.
    const history = await sql()`select level, changed_by from risk_level_settings
      where item_key = 'actions.local_write' order by changed_at desc, id desc limit 2`;
    expect(history.map((h) => [h.level, h.changed_by])).toEqual([
      ["default", "Bo"],
      ["high", "Ana"],
    ]);
  });

  it("rejects an unknown row or level, and needs the dashboard password", async () => {
    expect((await put({ key: "actions.nope", level: "high", changed_by: "Ana" })).status).toBe(400);
    expect((await put({ key: "actions.delete", level: "severe", changed_by: "Ana" })).status).toBe(
      400,
    );
    expect(
      (await put({ key: "actions.delete", level: "high", changed_by: "Ana" }, null)).status,
    ).toBe(401);
    expect((await riskLevelsRoute.GET(dashboardGet("/v1/risk-levels", null))).status).toBe(401);
  });
});
