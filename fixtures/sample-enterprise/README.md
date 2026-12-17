# Sample enterprise: SAMPLE DATA

A fictional enterprise, **Fjellvik Industrier ASA**, with **1,300 agents** on 6 platforms. Not real integration
output and not market evidence. Every agent is registered with `source = fixture`.

Fjellvik is a Norwegian industrial manufacturer (aluminium components) with plants in Raufoss, Sunndalsøra, Karmøy,
Gothenburg and Gdańsk, and offices in Oslo, Houston and Singapore. The portfolio is built to look like a real
company's, not a worst case:

- **52 use cases, reviewed by hand** in
  [`../../scripts/generate_sample_enterprise.py`](../../scripts/generate_sample_enterprise.py): knowledge assistants
  (SOPs, HR policy, IT helpdesk), personal helpers (meeting notes, inbox), drafting tools (RFQ responses, NCR/CAPA,
  maintenance notifications, shift handovers), engineering agents (PR review, dependency updates) and scheduled
  automations (AP invoice capture, OEE digests, predictive maintenance alerts).
- **Overlap:** the same job is built many times by different plants, teams and people, under plausible names
  (`Shift Handover Summary – Raufoss Line 3`, `Ingrid's Inbox Helper`, `mes-gateway-pr-reviewer`).
- **Platforms:** a Microsoft shop, so mostly Copilot Studio, then ChatGPT, Claude Code (engineering and data), in-house
  agents ("other"), n8n and Gemini.
- **Most agents pass.** About a quarter fail a policy, for realistic reasons: a connector added "just in case" and never
  used (`ACC-3`), a scheduled automation writing on its own without an exception (`OVS-1`), a write tool pre-allowed in a
  Claude Code folder (`OVS-2`), or no owner (`INV-1`). Governance has granted exceptions for most routine automations.
- **Usage patterns** for lifecycle views: daily, several per week, weekly, monthly (`every_days`), a burst then stopped,
  dormant and never used.
- `_sample` fields on each agent are generator notes (use case, usage, what was designed to go wrong). The seed ignores
  them.

The agents are split over four files so they load in rounds: `agents.json` here (100) and
`../sample-enterprise-batch-{1,2,3}/agents.json` (400 each). One script writes all four (fixed seed). After changing it,
also run `python3 -I scripts/generate_sample_directory.py`, because the owners' directory follows the agents.

Load it with the logistics company (from `apps/web`):

```bash
SEED_DATASETS=sample-enterprise,sample-enterprise-batch-1,sample-enterprise-batch-2,sample-enterprise-batch-3,sample-logistics pnpm seed
```

To replace sample agents that are already loaded, run `DEMO_RESET_ALLOWED=1 pnpm reset-demo` with the same
`SEED_DATASETS`: it deletes every sample agent, then seeds those folders (without it, only the sample company).

Seeded locally on 2026-11-22 with the logistics company (1,320 agents, ~37,600 sessions, ~140 s), the engine gave for
Fjellvik's 1,300: 306 (24%) fail at least one policy (`ACC-3` 201, `OVS-1` 78, `INV-1` 43, `OVS-2` 20). By status:
756 approved, 90 approved with issues, 198 needs fixes, 82 ready, 156 waiting for data (mostly never used, or
self-reported platforms whose writes `OVS-1` can't verify, ADR 0021) and 18 flagged. Risk: 1,042 high, 258 low.
Checked by `apps/web/test/sample-enterprise.test.ts`.
