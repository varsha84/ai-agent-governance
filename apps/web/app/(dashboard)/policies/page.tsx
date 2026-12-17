import type { Metadata } from "next";
import { PolicyManagerView } from "@/components/policy-manager-view";
import { organisationProfile } from "@/lib/organisation-profile";

export const metadata: Metadata = { title: "Agent standards · Runa" };

export default function Page() {
  return <PolicyManagerView profile={organisationProfile()} />;
}
