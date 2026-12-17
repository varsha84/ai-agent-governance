import type { Metadata } from "next";
import { LifecycleView } from "@/components/lifecycle-view";

export const metadata: Metadata = { title: "Lifecycle · Runa" };

export default function Page() {
  return <LifecycleView />;
}
