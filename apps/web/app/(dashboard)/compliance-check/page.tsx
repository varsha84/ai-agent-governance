import type { Metadata } from "next";
import { SecurityIssuesView } from "@/components/security-issues-view";
import { organisationProfile } from "@/lib/organisation-profile";

export const metadata: Metadata = { title: "Compliance Check · Runa" };

export default function Page() {
  return <SecurityIssuesView profile={organisationProfile()} />;
}
