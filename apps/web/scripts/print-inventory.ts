import { agentList } from "../lib/read-model";

/** Prints the sample agents as the inventory shows them: status and failing policies. */
export async function printInventory(): Promise<void> {
  const { summary, agents } = await agentList(true);
  for (const a of agents) {
    const fails = a.failing_controls.length ? `  failing: ${a.failing_controls.join(", ")}` : "";
    const label = a.source === "fixture" ? "sample" : a.source;
    console.log(
      `  ${a.name.padEnd(28)} ${a.platform.padEnd(15)} ${a.status.padEnd(21)} [${label}]${fails}`,
    );
  }
  console.log(
    `\n  ${summary.agents_total} agents, ${summary.agents_with_failing_policies} with failing policies, ` +
      `platforms: ${Object.entries(summary.agents_by_platform)
        .map(([p, n]) => `${p} ${n}`)
        .join(", ")}`,
  );
}
