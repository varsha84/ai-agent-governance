"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { CopyButton } from "./copy-button";
import { DirectoryConnect } from "./directory-connect";
import { InfoNote, IntegrationTile, Modal } from "./modal";
import { CheckIcon, CrossIcon, Eyebrow, PlannedBadge } from "./ui";
import { PageHead } from "./page-head";

const noopSubscribe = () => () => {};

function useOrigin() {
  return useSyncExternalStore(
    noopSubscribe,
    () => window.location.origin,
    () => null,
  );
}

// ---------- Platforms ----------
// Only Claude Code and the Claude plugin are wired to the backend. Every other platform is a design preview: it shows how
// connecting would work, with disabled actions and a "Planned" badge, so nobody mistakes it for live.
// Platforms sit in two sections: AI tools, then agent identities (ADR 0049).

type PlannedPreview = {
  title: string;
  code?: string[];
  input?: { label: string; placeholder: string };
  action?: string;
  note: string;
};

type PlatformGroup = "ai" | "identity";

type Platform = {
  id: string;
  /** Which section of the page the tile sits in. */
  group: PlatformGroup;
  name: string;
  /** Two-letter monogram for the picker tile (no vendor logos). */
  mark: string;
  tagline: string;
  live: boolean;
  /** Quick instructions shown behind the info button. */
  steps: { title: string; body: string }[];
  /** The design-preview connect card for a planned platform. `host` is this Runa's origin. */
  preview?: (host: string) => PlannedPreview;
};

const PLATFORMS: Platform[] = [
  {
    id: "claude-code",
    group: "ai",
    name: "Claude Code",
    mark: "CC",
    tagline: "One agent folder at a time",
    live: true,
    steps: [
      {
        title: "Paste it into Claude Code",
        body: "Open Claude Code in the agent's folder and paste the sentence. Claude explains what it will do and sends one short request with four fields to write in: name, owner, purpose and business process.",
      },
      {
        title: "It's screened straight away",
        body: "Claude registers the folder and shows the result against company policy, with a ready-to-paste fix for anything that fails. No code, no IT ticket.",
      },
      {
        title: "Activity reports itself",
        body: "Claude adds a hook to the folder's local settings. From the next session, each tool run is reported here within seconds and re-screened.",
      },
    ],
  },
  {
    id: "claude-plugin",
    group: "ai",
    name: "Claude plugin",
    mark: "CP",
    tagline: "Install once",
    live: true,
    steps: [
      {
        title: "Add the Runa marketplace",
        body: "In Claude Code, run the first command. It adds Runa's plugin marketplace. While Runa's repository is private, your GitHub account needs access to it.",
      },
      {
        title: "Install the plugin",
        body: "Install the plugin once per computer. It brings the reporting hooks with it; they stay silent in folders you haven't connected.",
      },
      {
        title: "Run /runa:connect in any folder",
        body: "The command sends the same four-field request, registers the folder and screens it. From the next session, tool runs in that folder are reported here. /runa:status shows whether a folder is connected.",
      },
      {
        title: "Optional: report every folder",
        body: "After connecting, /runa:connect offers to report the other folders you use Claude Code in. Say yes, and folders nobody has registered show up here as unregistered agents, so nothing built on this laptop stays invisible.",
      },
    ],
  },
  {
    id: "anthropic",
    group: "ai",
    name: "Anthropic",
    mark: "An",
    tagline: "Claude API and Agent SDK",
    live: false,
    steps: [
      {
        title: "Add Runa's hooks to the Agent SDK",
        body: "In code built with the Claude Agent SDK, pass Runa's hooks. Tool calls are reported, their content is not.",
      },
      {
        title: "Or connect your organisation",
        body: "An Anthropic admin connects Runa with an Admin API key, so Runa can list workspaces and the API keys in use.",
      },
      {
        title: "Each agent is screened",
        body: "Runa registers each agent and checks it against policy, just like Claude Code agents.",
      },
    ],
    preview: () => ({
      title: "Report from the Claude Agent SDK",
      code: [
        "from claude_agent_sdk import ClaudeAgentOptions",
        "from runa import runa_hooks",
        "",
        "options = ClaudeAgentOptions(hooks=runa_hooks())",
      ],
      action: "Connect Anthropic organisation",
      note: "Use the hooks in code, or connect your organisation with an Admin API key to list workspaces and keys.",
    }),
  },
  {
    id: "openai",
    group: "ai",
    name: "OpenAI",
    mark: "OA",
    tagline: "Agents SDK and Agent Builder",
    live: false,
    steps: [
      {
        title: "Add the Runa trace processor",
        body: "In code built with the OpenAI Agents SDK, add Runa's trace processor. Tool calls are reported, their content is not.",
      },
      {
        title: "Or connect your organisation",
        body: "An OpenAI admin connects Runa with an admin key, so Runa can list workflows built in Agent Builder.",
      },
      {
        title: "Each agent is screened",
        body: "Runa registers each agent and checks it against policy, just like Claude Code agents.",
      },
    ],
    preview: () => ({
      title: "Report from the OpenAI Agents SDK",
      code: [
        "from agents import add_trace_processor",
        "from runa import RunaTraceProcessor",
        "",
        "add_trace_processor(RunaTraceProcessor())",
      ],
      action: "Connect OpenAI organisation",
      note: "Use the trace processor in code, or connect your organisation with an admin key to list Agent Builder workflows.",
    }),
  },
  {
    id: "gemini",
    group: "ai",
    name: "Google Gemini",
    mark: "Ge",
    tagline: "Gemini Enterprise and Vertex AI",
    live: false,
    steps: [
      {
        title: "Sign in as a Google Cloud admin",
        body: "Grant Runa a read-only service account on the projects where agents are built.",
      },
      {
        title: "Agents are discovered",
        body: "Runa lists agents from Gemini Enterprise and Vertex AI Agent Builder, with their tools and data stores.",
      },
      {
        title: "Activity comes from Cloud Audit Logs",
        body: "Runa reads agent activity from Cloud Audit Logs and screens each agent against policy.",
      },
    ],
    preview: () => ({
      title: "Connect Google Cloud",
      action: "Sign in with Google",
      note: "Read-only access. Runa discovers agents in Gemini Enterprise and Vertex AI Agent Builder.",
    }),
  },
  {
    id: "mistral",
    group: "ai",
    name: "Mistral AI",
    mark: "Mi",
    tagline: "Le Chat and Agents API",
    live: false,
    steps: [
      {
        title: "Create a read-only API key",
        body: "In La Plateforme, create an API key for the workspace whose agents you want to register.",
      },
      {
        title: "Paste the key into Runa",
        body: "Runa lists the agents in the workspace, with their models, tools and connectors.",
      },
      {
        title: "Each agent is screened",
        body: "Runa checks each agent against policy and flags tools that need an approval step.",
      },
    ],
    preview: () => ({
      title: "Connect a Mistral workspace",
      input: { label: "La Plateforme API key", placeholder: "Paste a read-only API key" },
      action: "Connect workspace",
      note: "Runa lists agents built in Le Chat and with the Agents API, with their tools and connectors.",
    }),
  },
  {
    id: "github-copilot",
    group: "ai",
    name: "GitHub Copilot",
    mark: "GH",
    tagline: "Copilot coding agent",
    live: false,
    steps: [
      {
        title: "Install the Runa GitHub App",
        body: "An organisation owner installs the app with read-only access to Copilot settings and the audit log.",
      },
      {
        title: "Repositories with agents are found",
        body: "Runa lists repositories where the Copilot coding agent runs, with the MCP servers it is allowed to use.",
      },
      {
        title: "Each agent is screened",
        body: "Runa checks each repository's agent setup against policy and flags tools that need an approval step.",
      },
    ],
    preview: () => ({
      title: "Connect your GitHub organisation",
      action: "Install GitHub App",
      note: "Read-only. Runa reads Copilot settings, MCP configuration and the organisation audit log.",
    }),
  },
  {
    id: "langchain",
    group: "ai",
    name: "LangChain",
    mark: "LC",
    tagline: "LangGraph and LangSmith",
    live: false,
    steps: [
      {
        title: "Add Runa's callback handler",
        body: "In code built with LangChain or LangGraph, add Runa's callback handler. Tool calls are reported, their content is not.",
      },
      {
        title: "Or connect LangSmith",
        body: "Paste a LangSmith API key, so Runa can list the projects and deployments where agents run.",
      },
      {
        title: "Each agent is screened",
        body: "Runa registers each agent and checks it against policy, just like Claude Code agents.",
      },
    ],
    preview: () => ({
      title: "Report from LangChain and LangGraph",
      code: [
        "from runa.langchain import RunaCallbackHandler",
        "",
        'agent.invoke(inputs, config={"callbacks": [RunaCallbackHandler()]})',
      ],
      action: "Connect LangSmith",
      note: "Use the callback handler in code, or connect LangSmith to list projects and deployments.",
    }),
  },
  {
    id: "elevenlabs",
    group: "ai",
    name: "ElevenLabs",
    mark: "EL",
    tagline: "Conversational voice agents",
    live: false,
    steps: [
      {
        title: "Create a read-only API key",
        body: "In your ElevenLabs workspace, create an API key with read access to agents.",
      },
      {
        title: "Agents are discovered",
        body: "Runa lists every voice agent in the workspace, with its knowledge bases, tools and webhooks.",
      },
      {
        title: "Each agent is screened",
        body: "Runa checks each agent against policy, for example whether calls are recorded and which tools it can call mid-conversation.",
      },
    ],
    preview: () => ({
      title: "Connect an ElevenLabs workspace",
      input: { label: "ElevenLabs API key", placeholder: "Paste a read-only API key" },
      action: "Connect workspace",
      note: "Runa lists conversational agents with their tools, knowledge bases and webhooks.",
    }),
  },
  {
    id: "n8n",
    group: "ai",
    name: "n8n",
    mark: "n8",
    tagline: "AI Agent nodes in workflows",
    live: false,
    steps: [
      {
        title: "Create an n8n API key",
        body: "In your n8n instance, go to Settings → n8n API and create a key. Cloud and self-hosted both work.",
      },
      {
        title: "Workflows with agents are found",
        body: "Runa lists every workflow that uses an AI Agent node, with its model, tools and the credentials it can reach.",
      },
      {
        title: "Activity comes from executions",
        body: "Runa reads workflow executions to see which tools each agent ran, and screens it against policy.",
      },
    ],
    preview: () => ({
      title: "Connect an n8n instance",
      input: { label: "Instance URL and API key", placeholder: "https://your-team.app.n8n.cloud" },
      action: "Connect instance",
      note: "Runa reads workflows and executions through the n8n public API. It never edits a workflow.",
    }),
  },
  {
    id: "zapier",
    group: "ai",
    name: "Zapier",
    mark: "Za",
    tagline: "Zapier Agents and AI Zaps",
    live: false,
    steps: [
      {
        title: "Sign in as a Zapier admin",
        body: "Grant Runa read-only access to your Zapier team or company account.",
      },
      {
        title: "Agents are discovered",
        body: "Runa lists Zapier Agents and Zaps with AI steps, with the apps and accounts each one can act on.",
      },
      {
        title: "Each agent is screened",
        body: "Runa checks each agent against policy and flags actions that write data without an approval step.",
      },
    ],
    preview: () => ({
      title: "Connect your Zapier account",
      action: "Sign in with Zapier",
      note: "Read-only. Runa discovers Zapier Agents and Zaps that use AI steps.",
    }),
  },
  {
    id: "copilot",
    group: "ai",
    name: "Microsoft Copilot Studio",
    mark: "MS",
    tagline: "Copilot Studio agents",
    live: false,
    steps: [
      {
        title: "Sign in as a Microsoft 365 admin",
        body: "Grant Runa read-only consent for your tenant. Runa never gets write access.",
      },
      {
        title: "Agents are discovered",
        body: "Runa lists every Copilot Studio agent in your Power Platform environments, with its owner, connectors and actions.",
      },
      {
        title: "Activity comes from the audit log",
        body: "Runa reads agent activity from the Microsoft Purview audit log and screens each agent against policy.",
      },
    ],
    preview: () => ({
      title: "Connect your Microsoft 365 tenant",
      action: "Sign in with Microsoft",
      note: "Read-only admin consent. Runa discovers Copilot Studio agents across your Power Platform environments.",
    }),
  },
  {
    id: "lovable",
    group: "ai",
    name: "Lovable",
    mark: "Lo",
    tagline: "Add Runa as a connector",
    live: false,
    steps: [
      {
        title: "Open your Lovable workspace settings",
        body: "Go to Connectors and add a custom MCP connector.",
      },
      {
        title: "Paste the Runa connector URL",
        body: "Lovable's agent can then register each project with Runa and report the integrations it uses.",
      },
      {
        title: "Projects are screened",
        body: "Each Lovable app that calls an AI model shows up as an agent, with its data sources and integrations.",
      },
    ],
    preview: (host) => ({
      title: "Add Runa as a custom connector in Lovable",
      code: [`${host}/mcp`],
      note: "Workspace settings → Connectors → Custom MCP connector. Paste the URL above.",
    }),
  },
  {
    id: "okta",
    group: "identity",
    name: "Okta",
    mark: "Ok",
    tagline: "AI agent identities",
    live: false,
    steps: [
      {
        title: "Add Runa as an app in Okta",
        body: "Grant read-only API scopes. This is separate from using Okta as your employee directory below.",
      },
      {
        title: "Agent identities are discovered",
        body: "Runa lists the AI agents registered as identities in Okta, with their owners and the apps they can access.",
      },
      {
        title: "Access is checked against policy",
        body: "Runa matches each identity to an agent here and flags access that goes beyond the agent's stated purpose.",
      },
    ],
    preview: () => ({
      title: "Connect Okta for AI agents",
      action: "Connect Okta",
      note: "Read-only API scopes. Runa reads AI agent identities and the app access granted to them.",
    }),
  },
];

/** The page's two platform sections, in display order. */
const GROUPS: { id: PlatformGroup; title: string; info: string; question: string }[] = [
  {
    id: "ai",
    title: "AI tools and agent builders",
    info: "Coding assistants, agent frameworks, model providers and no-code agent builders. Connect a folder with one sentence or a plugin, add a few lines to the agent's code, or have an admin connect the tool once so Runa finds every agent in it.",
    question: "Which AI tool or framework is the agent built with?",
  },
  {
    id: "identity",
    title: "Agent identities",
    info: "Identity providers where AI agents are registered as identities. Runa matches each identity to an agent and checks the access it has been granted.",
    question: "Where are your agents' identities managed?",
  },
];

const RECORDED = [
  "Tool names and the connector (MCP server) they belong to",
  "For Bash, the names of the programs a command ran (like gh), never its arguments",
  "Whether a person approved each tool run",
  "Session start and end times",
  "Hashes of the folder's configuration files at each session start, never their content",
  "Registration answers: name, owner, purpose, business process, team, connectors, pre-allowed tools",
];

const NOT_RECORDED = [
  "Prompts and Claude's replies",
  "File contents, email bodies, documents",
  "Tool inputs and outputs",
];

// ---------- Page ----------

export function ConnectView() {
  const origin = useOrigin();
  const [openId, setOpenId] = useState<string | null>(null);
  const platform = PLATFORMS.find((p) => p.id === openId) ?? null;

  return (
    <div className="view">
      <PageHead
        title="Connections"
        info="Connect the platforms your teams build agents on. Runa records which tools an agent uses, never the content it handles."
      />

      {GROUPS.map((g) => (
        <section key={g.id} aria-labelledby={`${g.id}-title`} className="block">
          <header className="bh">
            <h2 id={`${g.id}-title`}>{g.title}</h2>
            <InfoNote label={g.title}>
              {g.info} Once it&rsquo;s connected, the agent shows up under{" "}
              <Link href="/agents" className="font-semibold text-primary hover:underline">
                Agent portfolio
              </Link>
              .
            </InfoNote>
          </header>
          <ul aria-label={g.question} className="plats">
            {PLATFORMS.filter((p) => p.group === g.id).map((p) => (
              <IntegrationTile
                key={p.id}
                mark={p.mark}
                name={p.name}
                sub={p.tagline}
                live={p.live}
                onAction={() => setOpenId(p.id)}
              />
            ))}
          </ul>
        </section>
      ))}

      <DirectoryConnect />

      <Modal
        open={platform !== null}
        onClose={() => setOpenId(null)}
        kicker={platform?.live ? "Integration" : "Design preview"}
        badge={platform && !platform.live && <PlannedBadge />}
        title={platform ? `Connect with ${platform.name}` : ""}
      >
        {platform && <ConnectDetails platform={platform} origin={origin} />}
      </Modal>
    </div>
  );
}

function ConnectDetails({ platform, origin }: { platform: Platform; origin: string | null }) {
  return (
    <>
      <ConnectCard platform={platform} origin={origin} />

      <div className="mt-5">
        <Eyebrow>How it works</Eyebrow>
        <ol className="mt-3 space-y-3">
          {platform.steps.map((s, i) => (
            <li key={s.title} className="flex gap-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary font-mono text-xs text-primary-foreground">
                {i + 1}
              </span>
              <div>
                <h3 className="text-sm font-extrabold tracking-tight">{s.title}</h3>
                <p className="mt-0.5 text-sm text-muted-foreground">{s.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>

      {platform.live && (
        <div className="mt-5 grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
          <div>
            <Eyebrow>What we record</Eyebrow>
            <ul className="mt-2 space-y-1.5">
              {RECORDED.map((r) => (
                <li key={r} className="flex gap-2 text-sm">
                  <CheckIcon className="mt-0.5 size-4 shrink-0 text-primary" />
                  {r}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <Eyebrow>What we never store</Eyebrow>
            <ul className="mt-2 space-y-1.5">
              {NOT_RECORDED.map((r) => (
                <li key={r} className="flex gap-2 text-sm">
                  <CrossIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  {r}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted-foreground">
              Claude Code sends the full event; Runa drops the content on arrival and never stores
              it.
            </p>
          </div>
        </div>
      )}
    </>
  );
}

// ---------- Connect cards ----------

function ConnectCard({ platform, origin }: { platform: Platform; origin: string | null }) {
  const host = origin ?? "https://…";
  return (
    <div className="connect-panel">
      {platform.id === "claude-code" && <ClaudeCodeCard origin={origin} />}
      {platform.id === "claude-plugin" && <ClaudePluginCard />}
      {platform.preview && <PlannedCard {...platform.preview(host)} />}
    </div>
  );
}

function ClaudeCodeCard({ origin }: { origin: string | null }) {
  const sentence = `Read ${origin ?? "https://…"}/connect.md and follow it to connect this folder to Runa.`;
  return (
    <>
      <h3 className="kicker">Copy this into Claude Code</h3>
      <div className="mt-3 flex flex-col gap-3 rounded-2xl bg-ink p-4 sm:flex-row sm:items-center sm:p-5">
        <p className="min-w-0 flex-1 font-mono text-[13.5px] leading-relaxed break-words text-ink-foreground">
          {origin ? sentence : <span className="text-ink-foreground/60">Loading…</span>}
        </p>
        <CopyButton
          text={sentence}
          label="Copy sentence"
          variant="primary"
          className="self-start sm:self-auto"
        />
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Works with Claude Code in the terminal, VS Code or the desktop app. One folder is one agent.
      </p>
    </>
  );
}

const PLUGIN_COMMANDS = [
  { label: "Add the marketplace", command: "/plugin marketplace add LIBU-123/trappetarn" },
  { label: "Install the plugin", command: "/plugin install runa@runa" },
  { label: "In the agent's folder", command: "/runa:connect" },
];

function ClaudePluginCard() {
  return (
    <>
      <h3 className="kicker">Install the Runa plugin for Claude Code</h3>
      <ol className="mt-3 space-y-2">
        {PLUGIN_COMMANDS.map((c, i) => (
          <li
            key={c.command}
            className="flex flex-col gap-2 rounded-2xl bg-ink p-3 sm:flex-row sm:items-center sm:p-4"
          >
            <div className="min-w-0 flex-1">
              <span className="font-mono text-[11px] tracking-widest text-ink-foreground/60 uppercase">
                {i + 1}. {c.label}
              </span>
              <p className="mt-0.5 font-mono text-[13.5px] break-all text-ink-foreground">
                {c.command}
              </p>
            </div>
            <CopyButton
              text={c.command}
              label="Copy"
              variant="primary"
              className="self-start sm:self-auto"
            />
          </li>
        ))}
      </ol>
      <p className="mt-3 text-xs text-muted-foreground">
        Install once per computer, then run /runa:connect in each agent&apos;s folder. One folder is
        one agent. Runa&apos;s repository is private for now, so your GitHub account needs access to
        it. Optionally, /runa:connect can also report every other folder, so unregistered agents
        show up too.
      </p>
    </>
  );
}

function PlannedCard({ title, code, input, action, note }: PlannedPreview) {
  return (
    <>
      <h3 className="kicker">{title}</h3>
      {code && (
        <pre className="mt-3 overflow-x-auto rounded-2xl bg-ink p-4 font-mono text-[13.5px] leading-relaxed text-ink-foreground/75 sm:p-5">
          {code.join("\n")}
        </pre>
      )}
      {input && (
        <label className="mt-3 block">
          <span className="text-xs font-semibold text-muted-foreground">{input.label}</span>
          <input
            type={/key|token/i.test(input.label) ? "password" : "text"}
            disabled
            placeholder={input.placeholder}
            className="mt-1 w-full cursor-not-allowed rounded-xl border border-dashed border-border bg-muted px-3 py-2 text-sm text-muted-foreground"
          />
        </label>
      )}
      {action && (
        <button
          type="button"
          disabled
          title="Not connected to Runa yet"
          className="mt-3 inline-flex cursor-not-allowed items-center rounded-full border border-dashed border-muted-foreground/45 px-4 py-2 text-sm font-semibold text-muted-foreground"
        >
          {action}
        </button>
      )}
      <p className="mt-3 text-xs text-muted-foreground">{note}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        A preview of what we&apos;re building. This option isn&apos;t connected to Runa yet; use
        Claude Code to connect an agent today.
      </p>
    </>
  );
}
