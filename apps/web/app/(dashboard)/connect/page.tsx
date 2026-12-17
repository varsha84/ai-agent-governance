import type { Metadata } from "next";
import { ConnectView } from "@/components/connect-view";

export const metadata: Metadata = { title: "Connections · Runa" };

export default function ConnectPage() {
  return <ConnectView />;
}
