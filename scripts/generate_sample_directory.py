#!/usr/bin/env python3
"""SAMPLE DATA. Builds a made-up employee directory for the sample companies' agent owners (ADR 0020), so
the "by department" views have something to show in the demo. Every person is invented, every email is on an
`.example` domain, and the dashboard loads this file with source = fixture, matched only against sample agents.

Run: python3 -I scripts/generate_sample_directory.py   (fixed seed: re-running gives the same files)
"""

from __future__ import annotations

import collections
import csv
import json
import random
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "fixtures/sample-directory/people.csv"
# The same file wrapped in JSON, so the app can bundle it (Vercel has no fixtures/ folder at runtime).
OUT_JSON = ROOT / "fixtures/sample-directory/people.json"
DATASETS = ["sample-company", "sample-enterprise", "sample-enterprise-batch-1", "sample-enterprise-batch-2",
            "sample-enterprise-batch-3", "sample-logistics"]
DOMAINS = {"Nordlys Energi AS": "nordlys.example", "Fjellvik Industrier ASA": "fjellvik.example",
           "Vossberg Logistik GmbH": "vossberg.example"}

# The agent's team label is the person's team; each team sits in one department.
DEPARTMENTS = {
    "Manufacturing": ["Plant Operations", "Maintenance", "Production Planning", "Process Engineering"],
    "HSE & Quality": ["HSE", "Quality"],
    "Supply Chain": ["Supply Chain"],
    "Engineering": ["Product Engineering", "DevOps", "Design Systems", "Platform", "Data Platform", "SRE", "Mobile", "Cloud Platform",
                    "Engineering", "Webshop", "Digital Commerce"],
    "IT": ["Service Desk", "Tier 1", "IAM", "IT"],
    "People": ["HR Shared Services", "People Ops", "Talent", "HR", "People & Culture"],
    "Customer": ["Customer Care", "CX", "Customer Support", "Customer Service", "Customer Operations", "Aftermarket"],
    "Finance": ["Tax", "Controlling", "Payments", "Treasury", "FP&A", "AP", "Finance"],
    "Sales": ["Inside Sales", "RevOps", "Enterprise Sales", "Sales", "Key Accounts", "UK Desk"],
    "Marketing": ["Content Studio", "Brand", "Growth", "Marketing", "Product Design"],
    "Procurement": ["Vendor Management", "Sourcing", "Procurement"],
    "Legal & Compliance": ["Regulatory Affairs", "Commercial Legal", "Financial Crime", "Privacy", "Legal",
                           "Trade Compliance", "Sustainability"],
    "Operations": ["BizOps", "Exec Office", "Operations", "Analytics", "Warehouse Hamburg", "Warehouse Leipzig",
                   "Fleet Operations", "Grid Operations", "Field Service"],
}
TEAM_TO_DEPARTMENT = {t: d for d, teams in DEPARTMENTS.items() for t in teams}


def ascii_slug(name: str) -> str:
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return ".".join(p.lower() for p in s.split())


def main() -> None:
    rng = random.Random(20261122)
    teams: dict[str, collections.Counter] = collections.defaultdict(collections.Counter)
    company: dict[str, str] = {}
    for ds in DATASETS:
        data = json.loads((ROOT / "fixtures" / ds / "agents.json").read_text())
        for a in data["agents"]:
            owner = a["registration"].get("owner_name")
            if owner:
                teams[owner][a["registration"]["team_label"]] += 1
                company.setdefault(owner, data["company"])

    missing = {t for c in teams.values() for t in c} - TEAM_TO_DEPARTMENT.keys()
    if missing:
        raise SystemExit(f"Add these teams to DEPARTMENTS: {sorted(missing)}")

    people = []
    for name in sorted(teams):
        team = teams[name].most_common(1)[0][0]
        people.append({"name": name, "team": team, "department": TEAM_TO_DEPARTMENT[team],
                       "domain": DOMAINS[company[name]]})

    # The first person of each department in each company leads it; everyone else reports to them.
    heads: dict[tuple[str, str], str] = {}
    for p in people:
        heads.setdefault((p["domain"], p["department"]), p["name"])

    # About 1 in 20 people has left, so the leavers view has something to show; never a department head.
    rows = []
    for p in people:
        head = heads[(p["domain"], p["department"])]
        left = p["name"] != head and rng.random() < 0.05
        rows.append({
            "name": p["name"],
            "email": f"{ascii_slug(p['name'])}@{p['domain']}",
            "chat handle": f"@{ascii_slug(p['name'])}",
            "department": p["department"],
            "team": p["team"],
            "manager": "" if p["name"] == head else head,
            "status": "left" if left else "active",
        })

    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    OUT_JSON.write_text(json.dumps({
        "_about": "SAMPLE DATA. Made-up employee directory for the sample companies' agent owners, generated by "
                  "scripts/generate_sample_directory.py. Same content as people.csv. Not real people.",
        "csv": OUT.read_text(),
    }, ensure_ascii=False, indent=2) + "\n")
    print(f"{len(rows)} people, {sum(r['status'] == 'left' for r in rows)} left, "
          f"{len({r['department'] for r in rows})} departments -> {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
