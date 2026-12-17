import type { Metadata } from "next";
import Image from "next/image";
import { RuneMark } from "@/components/app-sidebar";
import { Card, Eyebrow } from "@/components/ui";

export const metadata: Metadata = { title: "About · Runa" };

/**
 * The team photo. Drop the image in apps/web/public/ (e.g. team.jpg) and set this to "/team.jpg".
 * Until then the page shows a placeholder frame.
 */
const TEAM_PHOTO: string | null = "/team.webp";

/** In photo order, left to right. */
const FOUNDERS = ["Laura Albrecht", "Daniela Havlicek", "Lisa Bürger"];

const PILLARS = [
  {
    title: "Founded in Denmark",
    body: "Built in a culture that runs on trust and moves fast on innovation, and close to the Nordic enterprises already living with agent sprawl.",
  },
  {
    title: "Rooted in Germany and Austria",
    body: "We studied in cultures that put risk mitigation first. We think about audits, accountability and what can go wrong before we ship.",
  },
  {
    title: "Enterprise insiders",
    body: "We have worked in and sold to enterprises for years. We know how InfoSec, compliance and procurement decide, and what it takes to earn their trust.",
  },
];

function initials(name: string) {
  return name
    .split(" ")
    .map((part) => part[0])
    .join("");
}

export default function Page() {
  return (
    <div className="space-y-8">
      <div>
        <Eyebrow>About Runa</Eyebrow>
        <h1 className="mt-3 font-serif text-4xl leading-[1.05] font-light tracking-tight text-foreground sm:text-5xl">
          Risk-first thinking, <em className="text-primary">built for innovation</em>
        </h1>
        <p className="mt-3 max-w-2xl text-sm text-muted-foreground sm:text-base">
          Runa is the European platform for AI agent governance and safety. We help enterprises see
          every agent, prove it is under control and respond fast when something goes wrong.
        </p>
      </div>

      <div className="grid gap-6">
        <figure>
          <div className="relative aspect-[2/1] overflow-hidden rounded-2xl border border-border bg-card">
            {TEAM_PHOTO ? (
              <Image
                src={TEAM_PHOTO}
                alt="From left: Laura Albrecht, Daniela Havlicek and Lisa Bürger, the founders of Runa"
                fill
                sizes="(min-width: 1280px) 1200px, 100vw"
                className="object-cover"
                priority
                unoptimized
              />
            ) : (
              <div className="absolute inset-3 grid place-items-center rounded-xl border-2 border-dashed border-muted-foreground/30 text-center">
                <div className="px-6">
                  <RuneMark className="mx-auto size-10 text-primary/60" />
                  <p className="mt-3 text-sm font-semibold text-foreground">Team photo</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Lisa, Daniela and Laura, coming soon
                  </p>
                </div>
              </div>
            )}
          </div>
          <figcaption className="mt-2 text-xs text-muted-foreground">
            From left: {FOUNDERS.join(", ").replace(/, ([^,]*)$/, " and $1")}. Founders of Runa.
          </figcaption>
        </figure>

        <Card title="Our story">
          <div className="max-w-3xl space-y-3 text-sm leading-relaxed text-card-foreground">
            <p>
              We founded Runa in Denmark, but our roots are in Germany and Austria. We studied in
              cultures that ask “what could go wrong?” first.
            </p>
            <p>
              Today we work in a culture built on trust and innovation. Runa brings the two
              together: enterprises should be able to move fast with AI agents <em>because</em> the
              risk is under control.
            </p>
            <p>
              We have spent years working in and selling to enterprises, so we know the landscape
              from the inside: rigorous approval processes, demanding audits and InfoSec teams who
              are accountable for everything they cannot see.
            </p>
          </div>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {PILLARS.map((pillar) => (
          <Card key={pillar.title}>
            <h2 className="font-serif text-xl font-light tracking-tight text-foreground">
              {pillar.title}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{pillar.body}</p>
          </Card>
        ))}
      </div>

      <Card title="The founders">
        <ul className="grid gap-4 sm:grid-cols-3">
          {FOUNDERS.map((name) => (
            <li key={name} className="flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary font-mono text-xs font-semibold text-foreground">
                {initials(name)}
              </span>
              <span>
                <span className="block text-sm font-semibold text-foreground">{name}</span>
                <span className="block text-xs text-muted-foreground">Co-founder</span>
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
