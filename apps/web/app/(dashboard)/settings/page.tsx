import type { Metadata } from "next";
import { SettingsView } from "@/components/settings-view";
import { organisationProfile } from "@/lib/organisation-profile";

export const metadata: Metadata = { title: "Admin settings · Runa" };

export default function Page() {
  return <SettingsView profile={organisationProfile()} />;
}
