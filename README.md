<div align="center">

# Runa: AI Agent Governance Dashboard

**Know your AI agents: who owns them, what they can do, and whether they follow the rules.**

![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![.NET](https://img.shields.io/badge/.NET-10-512BD4?logo=dotnet&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Status](https://img.shields.io/badge/status-prototype-orange)

[Overview](#at-a-glance) · [Screenshots](#screenshots) · [Features](#what-the-prototype-does) · [Architecture](#how-it-is-built) · [Run it](#run-it-locally)

</div>

---

Runa is a prototype **register for AI agents**, built as a team project at a **Women Build AI** hackathon (November 2026), also known as *Trappetarn*.

## At a glance

```mermaid
flowchart LR
    A[AI agents] -->|report activity| B[Runa]
    B --> C[Inventory<br/>who owns what]
    B --> D[Checks<br/>pass or fail]
    B --> E[Evidence<br/>for auditors]
    C --> F[A person decides:<br/>approve, flag or retire]
    D --> F
    E --> F
    classDef blue fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
    classDef green fill:#dcfce7,stroke:#15803d,color:#05351a
    classDef purple fill:#ede9fe,stroke:#6d28d9,color:#2e1065
    classDef orange fill:#ffedd5,stroke:#c2410c,color:#4a1d05
    classDef grey fill:#f1f5f9,stroke:#475569,color:#0f172a
    class A orange
    class B blue
    class C,D,E green
    class F purple
```

**Colours:** 🟧 AI agents · 🟦 Runa · 🟩 what Runa gives you · 🟪 the human decision

## The problem

Companies are creating AI agents faster than they can keep track of them. Simple questions become hard to answer:

- Which agents do we have?
- Who is responsible for each one?
- What can it read, send or change?
- Has anyone approved it?
- What can we show an auditor?

Think of it as an **employee register, but for AI agents**: each one has a name, an owner, access rights and a status.

## Screenshots

All data shown is made up.

**Overview:** how many agents there are, where they are built and who is building them.

![Overview screen](screenshots/overview.png)

**Agent portfolio:** every agent with its owner, team, status and risk.

![Agent portfolio screen](screenshots/agents.png)

**Compliance Check:** failed checks and the frameworks they support.

![Compliance Check screen](screenshots/compliance-check.png)

## What the prototype does

| Screen | What you can do |
| --- | --- |
| Overview | See the whole agent estate at a glance |
| Agent portfolio | Open one agent: owner, purpose, tools, activity and evidence |
| Compliance Check | See failed checks, ordered by severity |
| Lifecycle manager | Follow agents from registration to retirement |
| Open employee tasks | Ask owners to fix or retire their agents |
| Agent standards | Choose which checks apply |
| Connections | Connect Claude Code so activity is reported |
| Reports | Print an evidence report or a management report |

### The checks

| Check | Question it answers |
| --- | --- |
| Agent has an owner | Is a person accountable? |
| No high-risk action is pre-allowed | Can it do something risky without asking? |
| High-risk actions need human approval | Did a person stay in control? |
| No unused connectors | Does it have more access than it needs? |
| Configuration matches what was screened | Has it changed since it was checked? |

A sixth check, an AI review of agent instructions, is planned and switched off.

The checks are linked to articles in the **EU AI Act, GDPR, NIS2 and ISO 27001**. The app also suggests an AI Act risk level, which a person confirms.

> This is a prototype with made-up sample data. It supports compliance work, but it does not certify that anything is compliant and it is not legal advice.

## Why it matters for AI governance

- **Accountability:** every agent should have a named owner.
- **Human oversight:** risky actions are checked for human approval.
- **Least access:** unused permissions are made visible.
- **Evidence:** results are saved as a history, ready for review.
- **Privacy:** it records information *about* tool use, not the content of prompts or replies.

## Rules it relates to

| Rule | What Runa helps to show |
| --- | --- |
| **EU AI Act** | A suggested risk level, human oversight, logs of tool use |
| **GDPR** | A named owner, limited access, records about agents |
| **NIS2** | Access control and screening of changes |
| **ISO 27001** | Access rights and configuration management |

These links are a first proposal and have not had a legal review.

## How it is built

```mermaid
flowchart LR
    U[Browser] --> W[Next.js and React<br/>localhost:3000]
    W -->|agent list, activity, evidence| N[ASP.NET Core API<br/>localhost:5080]
    W -->|everything else| T[TypeScript API<br/>inside Next.js]
    N --> DB[(PostgreSQL<br/>in Docker, port 15432)]
    T --> DB
    CC[Claude Code plugin] -->|reports| W
    classDef blue fill:#dbeafe,stroke:#1d4ed8,color:#0b1f4d
    classDef green fill:#dcfce7,stroke:#15803d,color:#05351a
    classDef purple fill:#ede9fe,stroke:#6d28d9,color:#2e1065
    classDef orange fill:#ffedd5,stroke:#c2410c,color:#4a1d05
    classDef grey fill:#f1f5f9,stroke:#475569,color:#0f172a
    class U grey
    class W,T blue
    class N purple
    class DB green
    class CC orange
```

**What the colours mean**

| Colour | Meaning |
| --- | --- |
| ⬜ Grey | Your browser |
| 🟦 Blue | Next.js and TypeScript |
| 🟪 Purple | .NET (C#) |
| 🟩 Green | Database |
| 🟧 Orange | Claude Code plugin |

## Tech stack

| Area | Technology | What it does here |
| --- | --- | --- |
| Screens | React 19, Next.js 16 | Pages and tabs you click |
| Language (screens) | TypeScript | JavaScript with types |
| Styling | Tailwind CSS 4 and CSS | Look and layout |
| Original backend | Next.js API routes | Saving, details, policy checks |
| New backend | ASP.NET Core (.NET 10), C# | Agent list, activity and evidence |
| Data access (.NET) | EF Core with Npgsql | Reads PostgreSQL from C# |
| Database | PostgreSQL 16 | Stores agents, people and results |
| Local database | Docker | Runs PostgreSQL on your computer |
| Packages | pnpm, NuGet | Installs libraries |
| Tests | Vitest | Tests the TypeScript code |
| Integration | Claude Code plugin | Reports agents and tool use |

The .NET version is **in progress**. See [dotnet/README.md](dotnet/README.md).

## Project folders

```
apps/web     screens and TypeScript API
dotnet       C# API
packages     policy checks
supabase     database setup scripts
fixtures     made-up sample data
plugins      Claude Code plugin
scripts      helper scripts
```

## Run it locally

<details>
<summary><b>Show the steps (Windows PowerShell)</b></summary>

You need Node 20.9+, the .NET 10 SDK and Docker Desktop.

**1. Database** (first time)

```powershell
docker run --name runa-db -e POSTGRES_PASSWORD=postgres -p 15432:5432 -d postgres:16
docker cp supabase/migrations runa-db:/migrations
docker exec runa-db sh -c 'for f in /migrations/*.sql; do psql -U postgres -q -v ON_ERROR_STOP=1 -f $f; done'
docker exec runa-db psql -U postgres -c "alter role trappetarn_app with login password 'localpass';"
```

Next time, only: `docker start runa-db`

**2. Settings:** copy the example file, which holds the local test values.

```powershell
Copy-Item .env.example apps/web/.env
```

Also set the database port to `15432` in `dotnet/Runa.Api/appsettings.json`. Never commit `apps/web/.env`.

**3. Backend** (terminal 1)

```powershell
dotnet run --project dotnet/Runa.Api
```

**4. Screens** (terminal 2)

```powershell
npm install -g pnpm@10.28.0
pnpm install
pnpm seed      # first time only: sample data
pnpm --filter @trappetarn/web dev
```

Open http://localhost:3000 and sign in:

| Field | Value |
| --- | --- |
| Username | `demo` (any name works) |
| Password | `demo123` |

This login is for running on your own computer only. A deployed site uses a different password.

Stop the app with `Ctrl+C` in each terminal.

### If something goes wrong

| Message | What to do |
| --- | --- |
| Docker daemon is not running | Open Docker Desktop, wait, try again |
| Address already in use (5080 or 3000) | Close the old terminal that is still running the app |
| Failed to connect to 127.0.0.1 | Run `docker start runa-db` and check the port is 15432 |
| `pnpm` is not recognized | Run `npm install -g pnpm@10.28.0` |

</details>

## What could come next

These ideas come from our product planning and are **not built yet**:

- Finding agents automatically in tools such as Microsoft Entra ID and Copilot Studio
- Spotting duplicate agents
- A simple lookup so employees can see which agents are approved
- Support for DORA and ISO/IEC 42001

## Team and my contribution

Runa was built as a **team project** at a Women Build AI hackathon. The original version is written in TypeScript.

**My contribution after the hackathon (Varsha):**

- Set up the project in my own repository and ran it locally
- Started moving the backend to ASP.NET Core and EF Core (agent list, activity and evidence), with help from an AI coding assistant
