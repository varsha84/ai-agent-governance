import { describe, expect, it } from "vitest";
import { frameworkOn, frameworkPlan } from "@/lib/framework-switch";

const FWS = ["eu_ai_act", "iso_27001", "owasp_llm"];
const pol = (id: string, enabled: boolean, ...fws: string[]) => ({
  control_id: id,
  enabled,
  supports: fws.map((framework) => ({ framework })),
});
const base = () => [
  pol("INV-1", true, "eu_ai_act"),
  pol("OVS-1", true, "eu_ai_act"),
  pol("OVS-2", true, "eu_ai_act"),
  pol("ACC-3", true, "iso_27001"),
  pol("CFG-1", true, "iso_27001"),
  pol("INS-1", false, "eu_ai_act", "owasp_llm"),
];

describe("framework switch", () => {
  it("is on when every linked policy that can run is on, ignoring INS-1 while it can't be switched on", () => {
    expect(frameworkOn("eu_ai_act", base())).toBe(true);
    expect(frameworkOn("iso_27001", base())).toBe(true);
    expect(frameworkOn("owasp_llm", base())).toBe(false);
  });

  it("is off when any linked policy is off", () => {
    const ps = base().map((p) => (p.control_id === "OVS-1" ? { ...p, enabled: false } : p));
    expect(frameworkOn("eu_ai_act", ps)).toBe(false);
    expect(frameworkPlan("eu_ai_act", ps, FWS)).toEqual({
      enable: true,
      change: ["OVS-1"],
      kept: [],
      unavailable: ["INS-1"],
    });
  });

  it("switching off changes only that framework's policies", () => {
    const plan = frameworkPlan("iso_27001", base(), FWS);
    expect(plan.enable).toBe(false);
    expect(plan.change).toEqual(["ACC-3", "CFG-1"]);
  });

  it("OWASP can't be switched on while INS-1 is unavailable", () => {
    expect(frameworkPlan("owasp_llm", base(), FWS).change).toEqual([]);
  });

  it("keeps a shared policy on for another framework that is on", () => {
    const ps = base().map((p) => (p.control_id === "INS-1" ? { ...p, enabled: true } : p));
    expect(frameworkOn("owasp_llm", ps)).toBe(true);
    const plan = frameworkPlan("eu_ai_act", ps, FWS);
    expect(plan.change).toEqual(["INV-1", "OVS-1", "OVS-2"]);
    expect(plan.kept).toEqual([{ id: "INS-1", for: ["owasp_llm"] }]);
    // After the change EU AI Act reads as off even though INS-1 stays on.
    const after = ps.map((p) =>
      plan.change.includes(p.control_id) ? { ...p, enabled: false } : p,
    );
    expect(frameworkOn("eu_ai_act", after)).toBe(false);
  });
});
