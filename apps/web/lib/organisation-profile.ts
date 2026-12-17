/**
 * The organisation profile (ADR 0028). Runa sets it per deployment in RUNA_ORGANISATION_PROFILE (JSON),
 * so the client can read it in Admin settings but never change it: only Runa can redeploy. With no
 * profile configured, the sample company's profile is shown and labelled as sample data.
 * Server only (it reads the environment): read it in a page and pass it to client components as a prop.
 */
import { parseOrganisationProfile, type OrganisationProfile } from "@trappetarn/controls";
import { SAMPLE_ORGANISATION_PROFILE } from "./sample-organisation-profile";

export function organisationProfile(): OrganisationProfile {
  const raw = process.env.RUNA_ORGANISATION_PROFILE;
  if (raw) {
    try {
      const parsed = parseOrganisationProfile(JSON.parse(raw));
      if (parsed) return { ...parsed, source: "runa" };
      console.error(
        JSON.stringify({
          msg: "RUNA_ORGANISATION_PROFILE is malformed; showing the sample profile",
        }),
      );
    } catch {
      console.error(
        JSON.stringify({
          msg: "RUNA_ORGANISATION_PROFILE is not JSON; showing the sample profile",
        }),
      );
    }
  }
  return { ...SAMPLE_ORGANISATION_PROFILE, source: "sample" };
}
