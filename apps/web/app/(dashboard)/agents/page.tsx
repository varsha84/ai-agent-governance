import type { Metadata } from "next";
import { InventoryView } from "@/components/inventory-view";

export const metadata: Metadata = { title: "Agents · Runa" };

export default function AgentsPage() {
  return <InventoryView />;
}
