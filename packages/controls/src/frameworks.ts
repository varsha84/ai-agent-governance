/**
 * Framework requirements for the compliance view (F29), including ones no policy covers.
 * References are proposals marked "verify" in context/domain/controls.md: keep the two in step.
 */
import { POLICIES } from "./policies";
import type { FindingKind } from "./read-api";
import type { FrameworkId, FrameworkRef, FrameworkRequirement } from "./types";

export const FRAMEWORK_REQUIREMENTS: FrameworkRequirement[] = [
  { framework: "eu_ai_act", ref: "Art. 4", title: "AI literacy of staff", linked_controls: [] },
  {
    framework: "eu_ai_act",
    ref: "Art. 14",
    title: "Human oversight",
    linked_controls: ["OVS-1", "OVS-2"],
    applies: "if_high_risk",
  },
  {
    framework: "eu_ai_act",
    ref: "Art. 26(1)",
    title: "Use according to instructions, with appropriate measures",
    linked_controls: ["INS-1"],
    applies: "if_high_risk",
  },
  {
    framework: "eu_ai_act",
    ref: "Art. 26(2)",
    title: "Human oversight assigned to competent people",
    linked_controls: ["INV-1", "OVS-1", "OVS-2"],
    applies: "if_high_risk",
  },
  {
    framework: "eu_ai_act",
    ref: "Art. 26(6)",
    title: "Keep logs (Runa keeps a log of tool use, not content)",
    linked_controls: [],
    applies: "if_high_risk",
  },
  {
    framework: "eu_ai_act",
    ref: "Art. 50",
    title: "Transparency towards people interacting with AI",
    linked_controls: [],
  },
  {
    framework: "gdpr",
    ref: "Art. 5(2)",
    title: "Accountability: someone answers for the processing",
    linked_controls: ["INV-1"],
  },
  {
    framework: "gdpr",
    ref: "Art. 25(1)",
    title: "Data protection by design",
    linked_controls: ["OVS-2"],
  },
  {
    framework: "gdpr",
    ref: "Art. 25(2)",
    title: "Data protection by default: only the access each purpose needs",
    linked_controls: ["ACC-3"],
  },
  { framework: "gdpr", ref: "Art. 30", title: "Records of processing", linked_controls: ["INV-1"] },
  {
    framework: "gdpr",
    ref: "Art. 32",
    title: "Security of processing: no disclosure without a person",
    linked_controls: ["OVS-1"],
  },
  {
    framework: "gdpr",
    ref: "Art. 35",
    title: "Impact assessment (DPIA) for high-risk processing",
    linked_controls: [],
  },
  {
    framework: "nis2",
    ref: "Art. 21(2)(i)",
    title: "Access control and asset management",
    linked_controls: ["INV-1", "OVS-1", "OVS-2", "ACC-3"],
  },
  {
    framework: "nis2",
    ref: "Art. 21(2)(e)",
    title: "Security in maintenance: changes are screened",
    linked_controls: ["CFG-1"],
  },
  {
    framework: "nis2",
    ref: "Art. 23",
    title: "Report significant incidents",
    linked_controls: [],
  },
  { framework: "iso_27001", ref: "A.5.18", title: "Access rights", linked_controls: ["ACC-3"] },
  {
    framework: "iso_27001",
    ref: "A.8.9",
    title: "Configuration management",
    linked_controls: ["CFG-1"],
  },
];

/**
 * Findings that aren't policies still count for a framework: dormant access is a data-minimisation
 * and access-control problem. Governance flags count for none.
 */
const NON_POLICY_REFS: Partial<Record<FindingKind, FrameworkRef[]>> = {
  idle: [
    { framework: "gdpr", ref: "Art. 5(1)(c)" },
    { framework: "nis2", ref: "Art. 21(2)(i)" },
  ],
};

/** The framework references one kind of finding gives evidence for. */
export function findingRefs(kind: FindingKind): FrameworkRef[] {
  return POLICIES.find((p) => p.id === kind)?.supports ?? NON_POLICY_REFS[kind] ?? [];
}

/** When a referenced duty binds: "now", or only once an agent is high-risk. */
export function refApplies(ref: FrameworkRef): "now" | "if_high_risk" {
  return (
    FRAMEWORK_REQUIREMENTS.find((r) => r.framework === ref.framework && r.ref === ref.ref)
      ?.applies ?? "now"
  );
}

export const FRAMEWORK_IDS: FrameworkId[] = ["eu_ai_act", "gdpr", "nis2", "iso_27001", "owasp_llm"];
