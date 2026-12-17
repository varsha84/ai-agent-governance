/**
 * Sample data (AGENTS.md rule 6): the organisation profile of the fictional sample company, an energy
 * utility (it runs meter-data and outage agents). Shown, with a sample label, only when Runa has not
 * configured RUNA_ORGANISATION_PROFILE for the deployment.
 */
import type { OrganisationProfile } from "@trappetarn/controls";

export const SAMPLE_ORGANISATION_PROFILE: Omit<OrganisationProfile, "source"> = {
  organisation: "Sample company (energy utility)",
  public_role: "none",
  nis2_entity: "essential",
  financial_entity: false,
  sme: false,
  set_by: "Runa onboarding",
  set_at: "2026-11-14T10:00:00Z",
};
