import { describe, expect, it } from "vitest";
import { suggestAiActLevel } from "./ai-act-level";
import { FRAMEWORK_REQUIREMENTS, findingRefs, refApplies } from "./frameworks";
import { frameworkScope, parseOrganisationProfile, type OrganisationProfile } from "./organisation";
import { POLICIES } from "./policies";

const profile = (over: Partial<OrganisationProfile> = {}): OrganisationProfile => ({
  organisation: "Acme",
  public_role: "none",
  nis2_entity: "none",
  financial_entity: false,
  sme: false,
  set_by: "Runa",
  set_at: "2026-11-14T10:00:00Z",
  source: "runa",
  ...over,
});

describe("suggestAiActLevel", () => {
  const none: { server: string; tools: string[] }[] = [];
  it("puts applicant screening in Annex III point 4", () => {
    const s = suggestAiActLevel({
      purpose: "Screens applicants against the job profile and moves them to the next stage.",
      business_process: null,
      connectors: none,
    });
    expect(s.level).toBe("high");
    expect(s.basis).toContain("Annex III point 4");
  });
  it("flags emotion recognition as prohibited", () => {
    const s = suggestAiActLevel({
      purpose: "Detects emotions of call-centre staff",
      business_process: null,
      connectors: none,
    });
    expect(s.level).toBe("unacceptable");
  });
  it("is limited when a configured tool writes to people", () => {
    const s = suggestAiActLevel({
      purpose: "Summarises the inbox",
      business_process: null,
      connectors: [{ server: "gmail", tools: ["send_email", "list_messages"] }],
    });
    expect(s).toEqual({ level: "limited", basis: expect.stringContaining("send_email") });
  });
  it("ignores read tools and accounting 'posts'", () => {
    const s = suggestAiActLevel({
      purpose: "Reads supplier invoices, matches them to POs and posts them.",
      business_process: null,
      connectors: [{ server: "slack", tools: ["read_channel"] }],
    });
    expect(s.level).toBe("minimal");
  });
  it("is minimal with no purpose", () => {
    expect(
      suggestAiActLevel({ purpose: null, business_process: null, connectors: none }).level,
    ).toBe("minimal");
  });
});

describe("framework references", () => {
  it("every policy reference is a known requirement", () => {
    for (const p of POLICIES)
      for (const s of p.supports.filter((x) => x.framework !== "owasp_llm"))
        expect(
          FRAMEWORK_REQUIREMENTS.some((r) => r.framework === s.framework && r.ref === s.ref),
          `${p.id} ${s.framework} ${s.ref}`,
        ).toBe(true);
  });
  it("idle counts for GDPR and NIS2, flags for nothing", () => {
    expect(findingRefs("idle").map((r) => r.framework)).toEqual(["gdpr", "nis2"]);
    expect(findingRefs("flagged")).toEqual([]);
  });
  it("AI Act oversight binds only high-risk agents; Art 50 binds now", () => {
    expect(refApplies({ framework: "eu_ai_act", ref: "Art. 14" })).toBe("if_high_risk");
    expect(refApplies({ framework: "eu_ai_act", ref: "Art. 50" })).toBe("now");
    expect(refApplies({ framework: "gdpr", ref: "Art. 32" })).toBe("now");
  });
});

describe("organisation profile", () => {
  it("always requires the AI Act and GDPR; NIS2 and DORA follow the profile", () => {
    const scope = (p: OrganisationProfile) =>
      Object.fromEntries(frameworkScope(p).map((s) => [s.framework, s.scope]));
    expect(scope(profile())).toMatchObject({
      eu_ai_act: "required",
      gdpr: "required",
      nis2: "voluntary",
      dora: "not_required",
    });
    expect(scope(profile({ nis2_entity: "essential", financial_entity: true }))).toMatchObject({
      nis2: "required",
      dora: "required",
    });
  });
  it("rejects malformed configuration", () => {
    const ok: Partial<OrganisationProfile> = profile();
    delete ok.source;
    expect(parseOrganisationProfile(ok)).toEqual(ok);
    expect(parseOrganisationProfile({ ...ok, nis2_entity: "maybe" })).toBeNull();
    expect(parseOrganisationProfile({ ...ok, set_at: "soon" })).toBeNull();
    expect(parseOrganisationProfile("x")).toBeNull();
  });
});
