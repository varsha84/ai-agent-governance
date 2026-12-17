import type { Metadata } from "next";
import { Suspense } from "react";
import { AgentView } from "@/components/agent-view";

export const metadata: Metadata = { title: "Agent · Runa" };

type Params = PageProps<"/agents/[id]">["params"];

/** The id is only known at request time, so it is read inside Suspense (Cache Components). */
export default function AgentPage(props: PageProps<"/agents/[id]">) {
  return (
    <Suspense>
      <AgentById params={props.params} />
    </Suspense>
  );
}

async function AgentById({ params }: { params: Params }) {
  const { id } = await params;
  return <AgentView key={id} id={id} />;
}
