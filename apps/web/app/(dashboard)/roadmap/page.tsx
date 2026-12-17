import type { Metadata } from "next";
import { RoadmapView } from "@/components/roadmap-view";

export const metadata: Metadata = { title: "Roadmap · Runa" };

export default function Page() {
  return <RoadmapView />;
}
