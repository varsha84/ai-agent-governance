import type { Metadata } from "next";
import { RequestsView } from "@/components/requests-view";

export const metadata: Metadata = { title: "Open employee tasks · Runa" };

export default function Page() {
  return <RequestsView />;
}
