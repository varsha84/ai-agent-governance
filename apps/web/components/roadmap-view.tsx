import Link from "next/link";
import { PageHead } from "./page-head";

type Item = { title: string; body: string; where: string; href?: string };

/**
 * Features designed but not built yet (ADR 0025). Static on purpose: the product shows only what
 * really runs, and this page is where the rest is named. Keep it in step with
 * context/product/features.md.
 */
const NEXT: Item[] = [
  {
    title: "Agent approval workflow",
    body: "Agents that pass every check go to a “Ready for approval” queue in Lifecycle manager. Reviewers from security, legal and the business sign off before an agent reaches production, and each sign-off is kept as evidence.",
    where: "Lifecycle manager",
    href: "/lifecycle",
  },
  {
    title: "Slack and Teams messages to owners",
    body: "Fix and retire requests reach the owner where they work, with the fix prompt attached, instead of only at their next Claude Code session.",
    where: "Open employee tasks",
    href: "/requests",
  },
  {
    title: "Compliance view by framework requirement",
    body: "Each EU AI Act, ISO/IEC 42001 and NIS2 requirement, which policies cover it, and the evidence for it.",
    where: "Agent standards",
    href: "/policies",
  },
];

const LATER: Item[] = [
  {
    title: "More agent platforms",
    body: "Copilot Studio, Mistral, Lovable and OpenAI agents, monitored the same way as Claude Code.",
    where: "Integrations",
    href: "/connect",
  },
  {
    title: "Directory connectors",
    body: "Entra ID, Okta and Google Workspace instead of a CSV upload, so an owner who leaves shows up the day they leave.",
    where: "Agent portfolio",
    href: "/agents",
  },
  {
    title: "Exceptions",
    body: "Allow one tool to act without asking on one agent, with a reason, an approver and an expiry date.",
    where: "Agent standards",
    href: "/policies",
  },
  {
    title: "Tamper-evident evidence",
    body: "A hash chain over the evidence log, so an auditor can check that nothing was changed after the fact.",
    where: "Evidence report",
  },
];

function Card({ item }: { item: Item }) {
  return (
    <div className="tl-card">
      <h3>{item.title}</h3>
      <p>{item.body}</p>
      <span className="where">
        {item.href ? (
          <Link href={item.href} className="hover:text-foreground hover:underline">
            {item.where}
          </Link>
        ) : (
          item.where
        )}
      </span>
    </div>
  );
}

/** Next first, then Later: one ordered line. Later features get hollow dots and dashed connectors. */
const ITEMS: { item: Item; tone: "next" | "later" }[] = [
  ...NEXT.map((item) => ({ item, tone: "next" as const })),
  ...LATER.map((item) => ({ item, tone: "later" as const })),
];

/**
 * One line down the middle of the page, each feature hanging off it on a dot and a short connector,
 * alternating sides. On phones the line moves to the left.
 */
function Timeline() {
  return (
    <ol className="tl" aria-label="Roadmap">
      {ITEMS.map(({ item, tone }, i) => (
        <li
          key={item.title}
          className={`tl-item tl-${tone} ${i % 2 === 0 ? "tl-left" : "tl-right"}`}
        >
          <span className="tl-dot" aria-hidden />
          <Card item={item} />
        </li>
      ))}
      <li className="tl-end" aria-hidden />
    </ol>
  );
}

/** The roadmap page, linked from the top bar: what Runa builds next. */
export function RoadmapView() {
  return (
    <div className="view">
      <PageHead
        title="Roadmap"
        info="What we plan to build next. Nothing on this page runs in the product yet."
      />
      <Timeline />
    </div>
  );
}
