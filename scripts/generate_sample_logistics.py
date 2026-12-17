#!/usr/bin/env python3
"""Generate fixtures/sample-logistics/agents.json: SAMPLE DATA, 20 hand-designed agents.

A fictional mid-size logistics company (Vossberg Logistik GmbH). Smaller and more deliberate than the
generated ~100-agent sample enterprise: every agent below is written by hand, so the demo can point at
specific examples. Built to show:
- overlap: 10 use cases, 7 of them built 2-3 times by different people under near-identical names
- a realistic mix: most agents are approved and pass; 7 fail at least one policy, for real-world reasons
  (a connector added and never used, writes pre-allowed, bypassPermissions, no owner)
- mixed autonomy and permission counts: from a 2-connector read-mostly helper to a 5-connector agent
  with pre-allowed write tools and bypassPermissions
- governance gaps: one without an owner, one flagged, one idle for 45 days but still connected

Deterministic (fixed seed). Format: apps/web/lib/seed.ts. Not real integration output, not market evidence.
Load it with: SEED_DATASETS=sample-logistics pnpm seed  (from apps/web)

Run: python3 scripts/generate_sample_logistics.py
Then: npx prettier --write fixtures/sample-logistics/agents.json (CI checks formatting)
"""

from __future__ import annotations

import json
import random
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "fixtures" / "sample-logistics" / "agents.json"

R, W = "external_read", "external_write"

# server -> {tool: class}. Read-like names follow the server's rule (get/list/search/read/fetch/find/query).
CATALOG: dict[str, dict[str, str]] = {
    "tms": {"list_shipments": R, "get_shipment": R, "update_eta": W, "book_carrier": W},
    "wms": {"get_stock_level": R, "list_bins": R, "create_transfer": W},
    "customs": {"get_declaration": R, "submit_declaration": W},
    "outlook": {"list_messages": R, "get_message": R, "send_email": W},
    "teams": {"list_channels": R, "post_message": W},
    "twilio": {"list_messages": R, "send_sms": W},
    "salesforce": {"query_records": R, "get_account": R, "update_opportunity": W},
    "sap": {"get_invoice": R, "get_vendor": R, "post_invoice": W, "create_payment": W},
    "coupa": {"get_po": R, "create_po": W, "approve_po": W},
    "sharepoint": {"search_documents": R, "get_document": R, "upload_document": W},
    "docusign": {"get_envelope": R, "send_envelope": W},
    "personio": {"get_employee": R, "list_timesheets": R, "approve_timesheet": W},
    "samsara": {"list_vehicles": R, "get_vehicle_diagnostics": R, "create_work_order": W},
    "servicenow": {"get_incident": R, "create_incident": W, "update_incident": W},
    "okta": {"list_users": R, "get_user": R, "deactivate_user": W, "assign_group": W},
    "snowflake": {"run_query": R},
    "zendesk": {"search_tickets": R, "get_ticket": R, "reply_ticket": W, "close_ticket": W},
    "stripe": {"list_charges": R, "create_refund": W},
    "gdrive": {"search_files": R, "read_file": R, "share_file": W},
}

# fmt: off
# (name, use case, team, owner or None, platform, autonomy, connectors, unused connectors,
#  registered_days_ago, extras)
# autonomy: low = every write approved by a person; medium = some writes autonomous, read tools
# pre-allowed; high = writes run autonomously, write tools pre-allowed (Claude Code only).
AGENTS = [
    # --- Shipment delay notifications: built 3 times ---
    ("Delay alert bot", "Shipment delay notifier", "Customer Operations", "Katrin Vogel", "claude_code", "high",
     ["tms", "outlook", "twilio", "salesforce"], ["salesforce"], 74, {"bypass": True, "flagged": True}),
    ("Late shipment notifier", "Shipment delay notifier", "Customer Operations", "Jonas Albrecht", "copilot_studio", "low",
     ["tms", "outlook"], [], 41, {"approved": 30}),
    ("ETA update agent", "Shipment delay notifier", "Key Accounts", "Mira Hoffmann", "n8n", "medium",
     ["tms", "outlook", "twilio"], ["twilio"], 19, {}),
    # --- Carrier invoice reconciliation: built 3 times ---
    ("Carrier invoice matcher", "Carrier invoice reconciliation", "Finance", "Deniz Yilmaz", "claude_code", "low",
     ["sap", "tms", "outlook"], [], 96, {"approved": 60}),
    ("Freight bill checker", "Carrier invoice reconciliation", "Finance", "Paul Richter", "chatgpt", "low",
     ["sap", "tms"], [], 52, {"approved": 40}),
    ("Carrier invoice matcher v2", "Carrier invoice reconciliation", "Transport Procurement", None, "claude_code", "high",
     ["sap", "tms", "coupa", "outlook", "teams"], ["coupa", "teams"], 23, {}),
    # --- Customs paperwork: built 3 times ---
    ("Customs docs assistant", "Customs declaration prep", "Trade Compliance", "Lena Schulz", "claude_code", "low",
     ["customs", "sharepoint", "tms"], [], 110, {"approved": 80}),
    ("Export declaration filler", "Customs declaration prep", "Trade Compliance", "Ahmed Karimi", "gemini", "low",
     ["customs", "sharepoint"], [], 37, {"approved": 20}),
    ("Brexit customs helper", "Customs declaration prep", "UK Desk", "Emily Clarke", "copilot_studio", "low",
     ["customs", "tms", "sharepoint", "docusign"], ["docusign"], 140, {"idle_since": 45, "approved": 100}),
    # --- Damaged goods claims: built 2 times ---
    ("Damage claims handler", "Damaged goods claims", "Customer Service", "Sofia Marino", "claude_code", "low",
     ["zendesk", "tms", "stripe"], [], 63, {"approved": 35}),
    ("Claims triage", "Damaged goods claims", "Customer Service", "Tim Becker", "n8n", "low",
     ["zendesk", "tms"], [], 28, {"approved": 14}),
    # --- Driver timesheets: built 2 times ---
    ("Driver timesheet checker", "Driver timesheet approval", "HR", "Nadia Petrova", "chatgpt", "low",
     ["personio", "samsara"], [], 58, {"approved": 45}),
    ("Timesheet autopilot", "Driver timesheet approval", "Fleet Operations", "Stefan Krause", "claude_code", "medium",
     ["personio", "samsara", "teams"], ["teams"], 15, {}),
    # --- Warehouse replenishment: built 2 times ---
    ("Stock reorder agent", "Warehouse replenishment", "Warehouse Hamburg", "Felix Wagner", "claude_code", "high",
     ["wms", "coupa", "sap", "teams", "snowflake"], ["sap", "teams"], 82, {}),
    ("Replenishment planner", "Warehouse replenishment", "Warehouse Leipzig", "Hanna Lehmann", "copilot_studio", "low",
     ["wms", "snowflake", "coupa"], [], 44, {"approved": 30}),
    # --- Customer quotes: built 2 times ---
    ("Freight quote writer", "Customer freight quotes", "Sales", "Marco Rossi", "claude_code", "low",
     ["salesforce", "tms", "outlook", "gdrive"], ["gdrive"], 70, {"approved": 50}),
    ("Spot rate quoter", "Customer freight quotes", "Sales", "Julia Neumann", "gemini", "low",
     ["salesforce", "tms", "outlook"], [], 12, {}),
    # --- One of a kind ---
    ("Fleet maintenance scheduler", "Fleet maintenance scheduling", "Fleet Operations", "Stefan Krause", "claude_code", "low",
     ["samsara", "servicenow", "outlook"], [], 88, {"approved": 70}),
    ("Leaver access remover", "Offboarding access removal", "IT", "Oliver Brandt", "claude_code", "low",
     ["okta", "personio", "servicenow"], [], 66, {"approved": 40}),
    ("CO2 report builder", "Emissions reporting", "Sustainability", "Clara Fischer", "other", "low",
     ["snowflake", "tms", "sharepoint"], [], 35, {"approved": 20}),
]
# fmt: on


def slug(s: str) -> str:
    return "".join(c if c.isalnum() else "-" for c in s.lower()).strip("-").replace("--", "-")


def build(seed: int = 7) -> dict:
    rng = random.Random(seed)
    out = []
    for name, use_case, team, owner, platform, autonomy, servers, unused, registered, extra in AGENTS:
        assert set(unused) <= set(servers) and servers[0] not in unused, name
        cc = platform == "claude_code"

        def step(server: str, tool: str, repeat: list[int]) -> dict:
            cls = CATALOG[server][tool]
            approval = "autonomous"
            if cls == W:
                approval = {"low": "human", "medium": rng.choice(["human", "autonomous"]), "high": "autonomous"}[autonomy]
            s = {"tool": f"mcp__{server}__{tool}", "approval": approval} if cc else {
                "tool": tool, "connector": server, "class": cls, "approval": approval}
            s["repeat"] = repeat
            return s

        routine = []
        for s in servers:
            if s in unused:
                continue
            reads = [t for t, c in CATALOG[s].items() if c == R]
            writes = [t for t, c in CATALOG[s].items() if c == W]
            for t in reads[: rng.randint(1, len(reads))]:
                routine.append(step(s, t, [1, rng.randint(1, 4)]))
            if writes:
                routine.append(step(s, rng.choice(writes), [0, rng.randint(1, 2)]))
        if cc:
            routine.append({"tool": "Read", "approval": "autonomous", "repeat": [0, 3]})

        reg: dict = {"name": name, "purpose": PURPOSES[use_case], "team_label": team, "platform": platform,
                     "connectors": [{"server": s, "tools": list(CATALOG[s])} for s in servers]}
        if owner:
            reg["owner_name"] = owner
        if cc:
            reg["folder_name"] = slug(name)
            allowed: list[str] = []
            if autonomy == "medium":
                allowed = [f"mcp__{s}__{t}" for s in servers for t, c in CATALOG[s].items() if c == R][:3]
            if autonomy == "high":
                allowed = [f"mcp__{servers[0]}__*"] + [
                    f"mcp__{s}__{t}" for s in servers[1:] for t, c in CATALOG[s].items() if c == W][:3]
            reg["allowed_tools"] = allowed
            if extra.get("bypass"):
                reg["default_mode"] = "bypassPermissions"

        window = min(registered - 1, rng.randint(7, 14))
        activity: dict = {"from_days_ago": window,
                          "sessions_per_day": rng.choice([[0, 2], [1, 3], [2, 4]]), "routine": routine}
        if "idle_since" in extra:
            activity["until_days_ago"] = extra["idle_since"]
            activity["from_days_ago"] = extra["idle_since"] + 14

        agent: dict = {
            "key": f"vossberg-{slug(name)}",
            "adapter": "claude_code" if cc else "generic",
            "_sample": {"autonomy": autonomy, "unused_connectors": sorted(unused), "use_case": use_case},
            "registration": reg,
            "registered_days_ago": registered,
            "activity": activity,
        }
        if "approved" in extra:
            agent["approved"] = {"days_ago": extra["approved"]}
        if extra.get("flagged"):
            agent["flagged"] = True
        out.append(agent)

    return {
        "_about": (
            "SAMPLE DATA. A fictional logistics company, Vossberg Logistik GmbH, with 20 hand-designed agents, "
            "generated by scripts/generate_sample_logistics.py to show agent sprawl: overlapping agents, unused "
            "connectors and mixed autonomy. Not real integration output and not market evidence. Every agent is "
            "registered with source = fixture and shows the 'Sample data' badge. The seed replays this activity "
            "through the real ingest code and policy engine; it never writes evidence directly. `_sample` fields "
            "are generator notes, ignored by the seed."
        ),
        "company": "Vossberg Logistik GmbH",
        "governance_team": "AI governance office (sample)",
        "agents": out,
    }


PURPOSES = {
    "Shipment delay notifier": "Watches shipments in the TMS and tells customers when a delivery will be late.",
    "Carrier invoice reconciliation": "Matches carrier freight invoices to booked shipments and posts the ones that agree.",
    "Customs declaration prep": "Fills export and import declarations from shipment documents and submits them.",
    "Damaged goods claims": "Handles customer claims for damaged goods and refunds the eligible ones.",
    "Driver timesheet approval": "Checks driver timesheets against vehicle logs and approves the routine ones.",
    "Warehouse replenishment": "Watches warehouse stock levels and raises purchase orders for low items.",
    "Customer freight quotes": "Prices freight requests from the rate tables and sends quotes to customers.",
    "Fleet maintenance scheduling": "Reads vehicle diagnostics and books maintenance work orders.",
    "Offboarding access removal": "Removes app access for leavers on their last day.",
    "Emissions reporting": "Builds the monthly CO2 emissions report from shipment data.",
}


def main() -> None:
    data = build()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, indent=1) + "\n")
    a = data["agents"]
    ratios = [len(x["_sample"]["unused_connectors"]) / len(x["registration"]["connectors"]) for x in a]
    print(f"Wrote {len(a)} agents to {OUT.relative_to(ROOT)}")
    print(f"  platforms: {dict(Counter(x['registration']['platform'] for x in a))}")
    print(f"  autonomy:  {dict(Counter(x['_sample']['autonomy'] for x in a))}")
    print(f"  with unused connectors: {sum(r > 0 for r in ratios)}, "
          f"no owner: {sum('owner_name' not in x['registration'] for x in a)}, "
          f"approved: {sum('approved' in x for x in a)}, flagged: {sum(bool(x.get('flagged')) for x in a)}")
    print(f"  use cases built more than once: "
          f"{sum(1 for c in Counter(x['_sample']['use_case'] for x in a).values() if c > 1)}")


if __name__ == "__main__":
    main()
