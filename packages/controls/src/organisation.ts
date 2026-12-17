/**
 * The organisation profile: a few answers that decide which laws apply to a client. Runa sets it at
 * onboarding; the client can read it but not change it (ADR 0028). Nobody switches a legal duty on
 * by hand: the profile does.
 */
import type { FrameworkId } from "./types";

/** Art 27 FRIA applies to public bodies, private providers of public services, and Annex III 5(b)/(c) banks and insurers. */
export type PublicRole = "public_body" | "public_service" | "bank" | "insurer" | "none";
/** NIS2 Art 3: essential or important entity, or out of scope. */
export type Nis2Entity = "essential" | "important" | "none";

export interface OrganisationProfile {
  organisation: string;
  public_role: PublicRole;
  nis2_entity: Nis2Entity;
  /** A DORA financial entity (Art 2). */
  financial_entity: boolean;
  /** SME or small mid-cap: lighter AI Act documentation (Reg 2026/1744). */
  sme: boolean;
  set_by: string;
  /** ISO date. */
  set_at: string;
  /** "sample" when no profile is configured and the sample company's profile is shown instead. */
  source: "runa" | "sample";
}

/** DORA isn't monitored yet, but the profile still decides whether it would apply. */
export type ScopedFramework = FrameworkId | "dora";

export type FrameworkScope = "required" | "voluntary" | "not_required";

export interface FrameworkScopeView {
  framework: ScopedFramework;
  scope: FrameworkScope;
  /** One line: why the profile puts it there. */
  why: string;
}

const ROLE_LABEL: Record<PublicRole, string> = {
  public_body: "Public body",
  public_service: "Private provider of a public service",
  bank: "Bank (credit scoring)",
  insurer: "Insurer (life or health pricing)",
  none: "None of these",
};

const NIS2_LABEL: Record<Nis2Entity, string> = {
  essential: "Essential entity",
  important: "Important entity",
  none: "Not in scope",
};

/** Which frameworks the profile makes required, and why. ISO 27001 and OWASP are always the client's choice. */
export function frameworkScope(p: OrganisationProfile): FrameworkScopeView[] {
  return [
    {
      framework: "eu_ai_act",
      scope: "required",
      why: "Every company that builds or uses AI agents in the EU.",
    },
    {
      framework: "gdpr",
      scope: "required",
      why: "Every company whose agents touch personal data.",
    },
    p.nis2_entity === "none"
      ? { framework: "nis2", scope: "voluntary", why: "Not an essential or important entity." }
      : {
          framework: "nis2",
          scope: "required",
          why: `${NIS2_LABEL[p.nis2_entity]} under NIS2.`,
        },
    p.financial_entity
      ? { framework: "dora", scope: "required", why: "A financial entity under DORA." }
      : { framework: "dora", scope: "not_required", why: "Not a financial entity." },
    { framework: "iso_27001", scope: "voluntary", why: "A voluntary standard: your choice." },
    { framework: "owasp_llm", scope: "voluntary", why: "Security guidance, not law: your choice." },
  ];
}

export function scopeOf(p: OrganisationProfile, framework: ScopedFramework): FrameworkScope {
  return frameworkScope(p).find((s) => s.framework === framework)?.scope ?? "voluntary";
}

export interface ProfileAnswer {
  question: string;
  answer: string;
  decides: string;
}

/** The profile as the Admin settings page lists it. */
export function profileAnswers(p: OrganisationProfile): ProfileAnswer[] {
  const fria = p.public_role !== "none";
  return [
    {
      question: "Public body, public service, bank or insurer?",
      answer: ROLE_LABEL[p.public_role],
      decides: fria
        ? "A fundamental rights impact assessment (AI Act Art 27) before any high-risk agent is used."
        : "No fundamental rights impact assessment (AI Act Art 27).",
    },
    {
      question: "NIS2 essential or important entity?",
      answer: NIS2_LABEL[p.nis2_entity],
      decides:
        p.nis2_entity === "none"
          ? "NIS2 is voluntary for you."
          : "NIS2 is required: Art 21 measures and incident reporting.",
    },
    {
      question: "Financial entity?",
      answer: p.financial_entity ? "Yes" : "No",
      decides: p.financial_entity ? "DORA is required." : "DORA doesn't apply.",
    },
    {
      question: "SME or small mid-cap?",
      answer: p.sme ? "Yes" : "No",
      decides: p.sme
        ? "Lighter AI Act technical documentation (Reg 2026/1744)."
        : "Full AI Act technical documentation if an agent is high-risk.",
    },
  ];
}

const PUBLIC_ROLES: PublicRole[] = ["public_body", "public_service", "bank", "insurer", "none"];
const NIS2_ENTITIES: Nis2Entity[] = ["essential", "important", "none"];

/** Validates a profile from configuration. Returns null when it is malformed. */
export function parseOrganisationProfile(raw: unknown): Omit<OrganisationProfile, "source"> | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.organisation !== "string" || r.organisation.trim() === "") return null;
  if (!PUBLIC_ROLES.includes(r.public_role as PublicRole)) return null;
  if (!NIS2_ENTITIES.includes(r.nis2_entity as Nis2Entity)) return null;
  if (typeof r.financial_entity !== "boolean" || typeof r.sme !== "boolean") return null;
  if (typeof r.set_by !== "string" || typeof r.set_at !== "string") return null;
  if (Number.isNaN(Date.parse(r.set_at))) return null;
  return {
    organisation: r.organisation,
    public_role: r.public_role as PublicRole,
    nis2_entity: r.nis2_entity as Nis2Entity,
    financial_entity: r.financial_entity,
    sme: r.sme,
    set_by: r.set_by,
    set_at: r.set_at,
  };
}
