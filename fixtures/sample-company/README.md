# Sample company (F9): SAMPLE DATA

A fictional company, **Nordlys Energi AS**, with 8 agents on 5 platforms. Not real integration output. Every agent is
registered with `source = fixture` and shows the "Sample data" badge.

- `agents.json`: registrations, governance state (approved, flagged, exceptions) and an activity script per agent.
  Times are days before the seed runs. Format and replay: [`../../apps/web/lib/seed.ts`](../../apps/web/lib/seed.ts).
- Claude Code agents are replayed as hook events through the Claude Code adapter; the others as normalized events
  through the generic adapter. The real policy engine writes all evidence.
- Load it with `pnpm seed`, or `DEMO_RESET_ALLOWED=1 pnpm reset-demo` to start over
  ([`../../apps/web/README.md`](../../apps/web/README.md)).

What the engine makes of it (checked by `apps/web/test/seed.test.ts`):

| Agent | Platform | Status | Failing |
| ----- | -------- | ------ | ------- |
| Outage report drafter | Claude Code | Approved (failed `OVS-1` 8 days ago, fixed) | none |
| Contract clause checker | Claude Code | Approved, issues open (SharePoint added after approval, never used) | `ACC-3` |
| Meter data QA | Claude Code | Pre-production | `OVS-1`, `OVS-2`, `ACC-3` |
| Customer reply assistant | ChatGPT | Flagged (replies sent without review since 3 days ago) | `OVS-1` |
| HR policy helper | ChatGPT | Ready | none |
| Field work order router | Copilot Studio | Approved (`OVS-1` waits for data: self-reported only, ADR 0021) | none |
| Supplier onboarding sync | n8n | Approved; idle for 31 days | none |
| Tender summary assistant | Gemini | Pre-production (no owner) | `INV-1` |
