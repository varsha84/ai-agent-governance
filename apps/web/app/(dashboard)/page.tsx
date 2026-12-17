import type { Metadata } from "next";
import { OverviewView } from "@/components/overview-view";

export const metadata: Metadata = { title: "Overview · Runa" };

export default function OverviewPage() {
  return <OverviewView />;
}
