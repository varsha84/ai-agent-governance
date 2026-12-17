#!/usr/bin/env python3
"""SAMPLE DATA. Generates the agent portfolio of the fictional enterprise Fjellvik Industrier ASA: 1,300 agents in
four files (fixtures/sample-enterprise with 100, and fixtures/sample-enterprise-batch-{1,2,3} with 400 each), in the
fixtures format of apps/web/lib/seed.ts. Not real integration output and not market evidence.

Fjellvik is a Norwegian industrial manufacturer (aluminium components) with plants in Raufoss, Sunndalsøra, Karmøy,
Gothenburg and Gdańsk, and offices in Oslo, Houston and Singapore. It is a Microsoft shop, so most agents are
Copilot Studio agents, then custom GPTs, Claude Code (engineering and data), n8n automations, Gemini and in-house
agents on Azure OpenAI ("other").

The portfolio is designed to look like a real one, use case by use case (USE_CASES, reviewed by hand):
- Most agents are low-risk: knowledge assistants, personal helpers and drafting tools that only read, or whose
  writes a person approves. They pass every policy.
- The same job is built many times by different sites and teams (overlap), under plausible names.
- About a quarter fail at least one policy, for realistic reasons: a connector added "just in case" and never used
  (ACC-3), a scheduled automation that writes on its own without an exception (OVS-1), a write tool pre-allowed in a
  Claude Code folder (OVS-2), a missing owner (INV-1). Governance has granted exceptions for most routine automations
  (posting to an internal Teams channel, parking an invoice for an AP clerk).
- Most production agents are approved; some are new and waiting for review; a handful are flagged.
- Usage patterns for lifecycle views: daily, several per week, weekly, monthly (`every_days`), a burst then
  stopped, dormant and never used. `_sample` fields are generator notes; the seed ignores them.

Deterministic (fixed seed): re-running gives the same files.
Run: python3 -I scripts/generate_sample_enterprise.py
Then: npx prettier --write "fixtures/sample-enterprise*/agents.json" (CI checks formatting)
And:  python3 -I scripts/generate_sample_directory.py (the owners' directory follows the agents)
"""

from __future__ import annotations

import collections
import json
import random
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
COMPANY = "Fjellvik Industrier ASA"
GOVERNANCE = "AI governance office (sample)"
FILES = [("sample-enterprise", 100), ("sample-enterprise-batch-1", 400), ("sample-enterprise-batch-2", 400),
         ("sample-enterprise-batch-3", 400)]
SEED = 20261122

R, W = "external_read", "external_write"

# server -> {tool: class}. Read tools start with get/list/search/read/fetch/find/query, which is how the Claude Code
# adapter classifies them (packages/controls/src/classify.ts); everything else is a write.
CATALOG: dict[str, dict[str, str]] = {
    "sharepoint": {"search_documents": R, "get_document": R, "upload_document": W},
    "confluence": {"search_pages": R, "get_page": R, "update_page": W},
    "teams": {"list_channels": R, "get_channel_messages": R, "post_message": W},
    "outlook": {"list_messages": R, "get_message": R, "create_draft": W, "send_email": W},
    "calendar": {"list_events": R, "create_event": W},
    "servicenow": {"search_knowledge": R, "get_incident": R, "create_incident": W, "update_incident": W},
    "workday": {"get_employee": R, "list_open_positions": R, "update_employee": W},
    "greenhouse": {"list_applications": R, "get_candidate": R, "move_stage": W, "send_rejection": W},
    "lms": {"list_courses": R, "assign_course": W},
    "sap": {"get_invoice": R, "get_vendor": R, "get_purchase_order": R, "get_material": R, "park_invoice": W,
            "post_invoice": W, "create_vendor": W},
    "coupa": {"list_requisitions": R, "get_requisition": R, "approve_requisition": W},
    "concur": {"list_reports": R, "get_report": R, "approve_report": W},
    "sap_pm": {"get_equipment": R, "list_notifications": R, "get_maintenance_plan": R, "create_notification": W,
               "create_work_order": W},
    "mes": {"get_production_orders": R, "get_line_status": R, "update_order_status": W},
    "historian": {"query_tags": R, "get_trend": R},
    "qms": {"search_ncrs": R, "get_ncr": R, "create_ncr": W, "update_capa": W},
    "ehs": {"list_incident_reports": R, "get_incident_report": R, "create_incident_report": W},
    "teamcenter": {"search_documents": R, "get_part": R, "create_change_request": W},
    "salesforce": {"query_records": R, "get_account": R, "update_opportunity": W, "create_task": W},
    "dynamics": {"search_cases": R, "get_case": R, "create_case_note": W, "reply_to_case": W},
    "docusign": {"get_envelope": R, "send_envelope": W},
    "snowflake": {"query_warehouse": R},
    "powerbi": {"list_datasets": R, "get_report": R, "refresh_dataset": W},
    "github": {"list_pull_requests": R, "get_pull_request": R, "get_file": R, "create_review_comment": W,
               "create_pull_request": W, "merge_pull_request": W},
    "jira": {"search_issues": R, "get_issue": R, "create_issue": W, "add_comment": W},
    "datadog": {"query_metrics": R, "list_monitors": R},
    "pagerduty": {"list_incidents": R, "acknowledge_incident": W},
    "sentry": {"list_issues": R, "get_issue": R},
    "azure": {"list_resources": R, "get_cost_report": R, "stop_vm": W},
    "entra_id": {"get_user": R, "list_group_members": R, "add_group_member": W, "disable_user": W},
    "hubspot": {"get_campaign": R, "list_contacts": R, "create_email_draft": W},
    "linkedin": {"get_page_analytics": R, "create_post": W},
    "customs_portal": {"get_declaration": R, "submit_declaration": W},
    "esg_hub": {"get_emissions": R, "submit_report": W},
    "bloomberg": {"get_quote": R},
    "gdrive": {"search_files": R, "read_file": R, "share_file": W},
}

PRODUCTION_SITES = ["Raufoss", "Sunndalsøra", "Karmøy", "Gothenburg", "Gdańsk"]
OFFICE_SITES = ["Oslo", "Houston", "Singapore"]
ALL_SITES = PRODUCTION_SITES + OFFICE_SITES

# fmt: off
# One entry per use case, reviewed by hand. Fields:
#   n          how many agents do this job (overlap: different sites, teams and people built it)
#   names      what people call it; a site, team, line or owner is added to tell copies apart
#   scope      how copies are told apart: "site" (production sites), "office", "team", "personal" (one per person),
#              "line" (site + production line) or "repo" (Claude Code folders named after a repo)
#   teams      team labels of the people who build it
#   pairs      optional (name, team) pairs for names that only one team would use
#   platforms  weighted platforms it gets built on
#   reads      (server, tool) read every session; writes: (server, tool) the job writes with
#   mode       "none" (read-only), "human" (a person approves each write: drafts, confirmations) or
#              "auto" (scheduled, writes on its own; governance grants an exception with probability `exception`)
#   extras     connectors people plausibly add and then never use (the ACC-3 failure when it happens)
#   local      Claude Code local tools it uses (Read, Grep, Edit, Bash)
USE_CASES: list[dict] = [
    # ---------- Knowledge assistants (read-only, the long tail) ----------
    dict(id="hr-policy", n=40, names=["HR Policy Assistant", "Ask HR", "Employee Handbook Helper", "People Policy Q&A",
         "Leave & Benefits FAQ", "HR Helpdesk Copilot"], scope="office",
         teams=["People Ops", "HR Shared Services"],
         purpose="Answers employee questions about leave, benefits and HR policies from the handbook.",
         platforms={"copilot_studio": 60, "chatgpt": 25, "gemini": 10, "other": 5},
         reads=[("sharepoint", "search_documents"), ("sharepoint", "get_document")], writes=[], mode="none",
         extras=["workday", "teams"]),
    dict(id="sop-finder", n=68, names=["Work Instruction Finder", "SOP Assistant", "Ask the SOPs",
         "Procedure Lookup", "Operator Handbook Q&A", "Line Documentation Helper"], scope="site",
         teams=["Plant Operations", "Process Engineering", "Quality"],
         purpose="Finds the right work instruction or SOP for a machine, product or process step.",
         platforms={"copilot_studio": 60, "chatgpt": 15, "gemini": 5, "other": 20},
         reads=[("sharepoint", "search_documents"), ("teamcenter", "search_documents")], writes=[], mode="none",
         extras=["confluence", "gdrive"]),
    dict(id="hse-procedures", n=30, names=["HSE Procedures Assistant", "Safety Rules Q&A", "Ask HSE",
         "Permit-to-Work Helper", "Chemical Safety Lookup"], scope="site", teams=["HSE"],
         purpose="Answers questions about safety procedures, permits and chemical data sheets.",
         platforms={"copilot_studio": 70, "chatgpt": 15, "other": 15},
         reads=[("sharepoint", "search_documents"), ("ehs", "list_incident_reports")], writes=[], mode="none",
         extras=["teams"]),
    dict(id="it-helpdesk", n=30, names=["IT Helpdesk Assistant", "Ask IT", "Service Desk Copilot",
         "Password & Access FAQ", "IT Self-Service Bot"], scope="office", teams=["Service Desk"],
         purpose="Answers IT questions from the knowledge base and opens a ticket when the user confirms.",
         platforms={"copilot_studio": 75, "chatgpt": 15, "other": 10},
         reads=[("servicenow", "search_knowledge"), ("servicenow", "get_incident")],
         writes=[("servicenow", "create_incident")], mode="human", extras=["entra_id", "teams"]),
    dict(id="sales-enablement", n=35, names=["Product Knowledge Assistant", "Alloy Spec Finder", "Sales Enablement Copilot",
         "Ask Product Management", "Datasheet Q&A"], scope="team", teams=["Key Accounts", "Inside Sales", "Sales"],
         purpose="Answers customer-facing staff's questions about alloys, tolerances and product data sheets.",
         platforms={"copilot_studio": 45, "chatgpt": 35, "gemini": 15, "other": 5},
         reads=[("sharepoint", "search_documents"), ("teamcenter", "get_part")], writes=[], mode="none",
         extras=["salesforce", "gdrive"]),
    dict(id="contract-review", n=25, names=["Contract Clause Checker", "Contract Review Assistant", "MSA Review Helper",
         "Supplier Contract Scanner", "Terms Deviation Finder"], scope="team", teams=["Commercial Legal"],
         purpose="Flags clauses that deviate from Fjellvik's standard terms in customer and supplier contracts.",
         platforms={"chatgpt": 45, "copilot_studio": 30, "claude_code": 15, "other": 10},
         reads=[("sharepoint", "search_documents"), ("sharepoint", "get_document")], writes=[], mode="none",
         extras=["docusign", "salesforce"]),
    dict(id="supplier-risk", n=15, names=["Supplier Risk Screener", "Supplier Due Diligence Helper",
         "Vendor Risk Summary"], scope="team", teams=["Sourcing", "Vendor Management"],
         purpose="Summarises supplier risk from audits, certificates and spend before a sourcing decision.",
         platforms={"chatgpt": 40, "copilot_studio": 40, "other": 20},
         reads=[("coupa", "list_requisitions"), ("sharepoint", "search_documents"), ("sap", "get_vendor")],
         writes=[], mode="none", extras=["snowflake", "outlook"]),
    dict(id="spare-parts", n=30, names=["Spare Parts Finder", "Aftermarket Parts Lookup", "Part Number Assistant",
         "Replacement Part Helper"], scope="office", teams=["Aftermarket", "Customer Service"],
         purpose="Finds the right spare part and stock position for a customer's installed equipment.",
         platforms={"copilot_studio": 55, "chatgpt": 20, "other": 25},
         reads=[("teamcenter", "get_part"), ("sap", "get_material")], writes=[], mode="none",
         extras=["salesforce", "dynamics"]),
    dict(id="trade-compliance", n=12, names=["Export Control Classifier", "HS Code Assistant",
         "Dual-Use Screening Helper"], scope="team", teams=["Trade Compliance"],
         purpose="Suggests HS codes and export-control classifications for parts, for a specialist to confirm.",
         platforms={"chatgpt": 40, "copilot_studio": 30, "claude_code": 20, "other": 10},
         reads=[("teamcenter", "get_part"), ("customs_portal", "get_declaration")], writes=[], mode="none",
         extras=["sharepoint"]),
    dict(id="writing-assistant", n=45, names=["Technical Translator NO-EN", "Writing Assistant", "Report Proofreader",
         "Plain Language Rewriter", "Translation Helper DE-NO", "Polish-English Translator"], scope="team",
         teams=["Product Engineering", "Marketing", "Quality", "Commercial Legal", "Plant Operations", "People Ops"],
         purpose="Translates and proofreads documents. Has no connectors: people paste the text in.",
         platforms={"chatgpt": 55, "copilot_studio": 20, "gemini": 20, "other": 5},
         reads=[], writes=[], mode="none", extras=[]),

    # ---------- Personal helpers (one per person) ----------
    dict(id="meeting-notes", n=80, names=["Meeting Notes Assistant", "Minutes Helper", "Action Item Tracker",
         "Meeting Summariser"], scope="personal",
         teams=["Key Accounts", "Controlling", "Product Engineering", "Plant Operations", "Sourcing", "People Ops",
                "Exec Office", "Quality", "Maintenance", "Brand", "Platform", "Supply Chain"],
         purpose="Summarises meetings and drafts the follow-up email with action items for the owner to send.",
         platforms={"chatgpt": 40, "copilot_studio": 40, "gemini": 20},
         reads=[("calendar", "list_events"), ("teams", "get_channel_messages")], writes=[("outlook", "create_draft")],
         mode="human", extras=["sharepoint", "gdrive"]),
    dict(id="inbox-helper", n=60, names=["Inbox Helper", "Email Triage Assistant", "Mail Prioritiser",
         "Reply Drafter"], scope="personal",
         teams=["Key Accounts", "Inside Sales", "AP", "Controlling", "Sourcing", "Customer Service", "Exec Office",
                "Production Planning", "Commercial Legal", "Talent"],
         purpose="Sorts the owner's inbox by urgency and drafts replies for them to review and send.",
         platforms={"copilot_studio": 45, "chatgpt": 40, "gemini": 15},
         reads=[("outlook", "list_messages"), ("outlook", "get_message")], writes=[("outlook", "create_draft")],
         mode="human", extras=["calendar", "teams"]),

    # ---------- Drafting assistants (a person approves every write) ----------
    dict(id="rfq-response", n=30, names=["RFQ Response Drafter", "Tender Response Assistant", "Quote Letter Writer",
         "Bid Assistant"], scope="team", teams=["Key Accounts", "Inside Sales"],
         purpose="Drafts RFQ and tender responses from past bids and product data, saved for the account manager.",
         platforms={"copilot_studio": 40, "chatgpt": 35, "claude_code": 15, "other": 10},
         reads=[("sharepoint", "search_documents"), ("salesforce", "query_records")],
         writes=[("sharepoint", "upload_document")], mode="human", extras=["docusign", "teamcenter"]),
    dict(id="variance-commentary", n=25, names=["Variance Commentary Drafter", "Month-End Commentary Assistant",
         "Cost Centre Explainer", "Forecast Narrative Writer"], scope="site", teams=["Controlling", "FP&A"],
         purpose="Drafts month-end variance commentary per cost centre for the controller to edit.",
         platforms={"copilot_studio": 40, "claude_code": 25, "chatgpt": 25, "other": 10},
         reads=[("snowflake", "query_warehouse"), ("powerbi", "get_report")],
         writes=[("sharepoint", "upload_document")], mode="human", extras=["outlook", "teams"]),
    dict(id="ncr-analyst", n=30, names=["NCR Analyst", "Nonconformance Assistant", "Quality Deviation Helper",
         "CAPA Assistant"], scope="site", teams=["Quality"],
         purpose="Groups nonconformance reports, suggests root causes and drafts CAPA updates for a quality engineer.",
         platforms={"copilot_studio": 45, "claude_code": 20, "chatgpt": 15, "other": 20},
         reads=[("qms", "search_ncrs"), ("qms", "get_ncr"), ("teamcenter", "get_part")],
         writes=[("qms", "update_capa")], mode="human", extras=["mes", "sharepoint"]),
    dict(id="8d-report", n=18, names=["8D Report Drafter", "Supplier Complaint Assistant", "Customer Complaint 8D Helper"],
         scope="site", teams=["Quality"],
         purpose="Drafts 8D reports for customer and supplier complaints from the NCR record.",
         platforms={"chatgpt": 40, "copilot_studio": 40, "other": 20},
         reads=[("qms", "get_ncr"), ("sharepoint", "search_documents")], writes=[("sharepoint", "upload_document")],
         mode="human", extras=["outlook"]),
    dict(id="hse-incident", n=25, names=["Incident Report Helper", "Near-Miss Reporter", "HSE Observation Assistant",
         "Safety Incident Drafter"], scope="site", teams=["HSE", "Plant Operations"],
         purpose="Helps operators write up incidents and near misses; a supervisor submits the report.",
         platforms={"copilot_studio": 65, "other": 20, "chatgpt": 15},
         reads=[("ehs", "list_incident_reports"), ("ehs", "get_incident_report")],
         writes=[("ehs", "create_incident_report")], mode="human", extras=["teams", "sharepoint"]),
    dict(id="maintenance-wo", n=55, names=["Maintenance Assistant", "Work Order Helper", "Breakdown Troubleshooter",
         "Maintenance Notification Drafter", "Equipment History Assistant"], scope="line", teams=["Maintenance"],
         purpose="Looks up equipment history and sensor trends, and drafts a maintenance notification for the planner.",
         platforms={"copilot_studio": 55, "other": 30, "n8n": 15},
         reads=[("sap_pm", "get_equipment"), ("sap_pm", "list_notifications"), ("historian", "get_trend")],
         writes=[("sap_pm", "create_notification")], mode="human", extras=["teamcenter", "sharepoint"]),
    dict(id="shift-handover", n=50, names=["Shift Handover Summary", "Shift Report Assistant", "Handover Notes",
         "Shift Log Summariser"], scope="line", teams=["Plant Operations"],
         purpose="Summarises the last shift's orders, stops and safety events for the incoming shift leader to post.",
         platforms={"copilot_studio": 55, "other": 25, "chatgpt": 20},
         reads=[("mes", "get_production_orders"), ("mes", "get_line_status"), ("ehs", "list_incident_reports")],
         writes=[("teams", "post_message")], mode="human", extras=["sap_pm", "sharepoint"]),
    dict(id="production-schedule", n=20, names=["Production Schedule Assistant", "Capacity Check Helper",
         "Order Sequencing Advisor"], scope="site", teams=["Production Planning"],
         purpose="Answers planners' questions about order status, capacity and material availability.",
         platforms={"copilot_studio": 40, "claude_code": 20, "other": 40},
         reads=[("mes", "get_production_orders"), ("sap", "get_material")], writes=[], mode="none",
         extras=["snowflake", "teams"]),
    dict(id="ecr-drafter", n=20, names=["Change Request Drafter", "ECR Assistant", "Engineering Change Helper"],
         scope="team", teams=["Product Engineering", "Process Engineering"],
         purpose="Drafts engineering change requests in Teamcenter from a design review, for the engineer to submit.",
         platforms={"claude_code": 40, "copilot_studio": 40, "other": 20},
         reads=[("teamcenter", "get_part"), ("teamcenter", "search_documents")],
         writes=[("teamcenter", "create_change_request")], mode="human", extras=["jira", "sharepoint"]),
    dict(id="customer-case-reply", n=35, names=["Case Reply Drafter", "Customer Service Copilot", "Complaint Reply Assistant",
         "Delivery Query Assistant"], scope="office", teams=["Customer Service", "Aftermarket"],
         purpose="Drafts replies to customer cases from order and delivery data; an agent reviews and sends.",
         platforms={"copilot_studio": 70, "chatgpt": 15, "other": 15},
         reads=[("dynamics", "search_cases"), ("dynamics", "get_case"), ("sap", "get_purchase_order")],
         writes=[("dynamics", "reply_to_case")], mode="human", extras=["salesforce", "sharepoint"]),
    dict(id="recruiting-screen", n=12, names=["Applicant Screening Assistant", "CV Summary Helper",
         "Candidate Shortlist Assistant"], scope="office", teams=["Talent"],
         purpose="Summarises applications against the job profile; a recruiter decides who moves on.",
         platforms={"copilot_studio": 50, "chatgpt": 40, "other": 10},
         reads=[("greenhouse", "list_applications"), ("greenhouse", "get_candidate")],
         writes=[("greenhouse", "move_stage")], mode="human", extras=["workday", "outlook"]),
    dict(id="job-ads", n=18, names=["Job Ad Writer", "Vacancy Text Assistant", "Job Description Helper"],
         scope="office", teams=["Talent"],
         purpose="Writes job ads and descriptions from the open position and team notes.",
         platforms={"chatgpt": 55, "copilot_studio": 35, "gemini": 10},
         reads=[("workday", "list_open_positions")], writes=[], mode="none", extras=["sharepoint"]),
    dict(id="onboarding", n=20, names=["Onboarding Assistant", "New Starter Guide", "First Week Planner"],
         scope="site", teams=["People Ops", "HR Shared Services"],
         purpose="Gives new starters their first-week plan and books intro meetings after HR confirms.",
         platforms={"copilot_studio": 70, "chatgpt": 20, "other": 10},
         reads=[("workday", "get_employee"), ("sharepoint", "search_documents")],
         writes=[("calendar", "create_event")], mode="human", extras=["lms", "teams"]),
    dict(id="access-request", n=12, names=["Access Request Helper", "Group Membership Assistant",
         "App Access Copilot"], scope="office", teams=["IAM", "Service Desk"],
         purpose="Checks access requests against role profiles and adds people to groups when IAM approves.",
         platforms={"copilot_studio": 50, "claude_code": 30, "other": 20},
         reads=[("entra_id", "get_user"), ("entra_id", "list_group_members"), ("servicenow", "get_incident")],
         writes=[("entra_id", "add_group_member")], mode="human", extras=["workday"]),
    dict(id="marketing-content", n=30, names=["Content Drafter", "Newsletter Assistant", "Case Study Writer",
         "Trade Fair Copy Helper", "Brand Voice Assistant"], scope="team", teams=["Brand", "Marketing", "Content Studio"],
         purpose="Drafts campaign emails, case studies and web copy in Fjellvik's brand voice for review.",
         platforms={"chatgpt": 45, "gemini": 30, "copilot_studio": 20, "other": 5},
         reads=[("sharepoint", "search_documents"), ("hubspot", "get_campaign")],
         writes=[("hubspot", "create_email_draft")], mode="human", extras=["linkedin", "gdrive"]),
    dict(id="linkedin-posts", n=8, names=["LinkedIn Post Assistant", "Social Post Scheduler"], scope="team",
         teams=["Content Studio", "Brand"],
         purpose="Writes LinkedIn posts from company news and publishes them once marketing approves.",
         platforms={"chatgpt": 40, "n8n": 40, "gemini": 20},
         reads=[("linkedin", "get_page_analytics")], writes=[("linkedin", "create_post")], mode="human",
         extras=["sharepoint", "hubspot"]),
    dict(id="board-pack", n=8, names=["Board Pack Builder", "Management Report Assistant", "Exec Summary Drafter"],
         scope="team", teams=["Exec Office", "FP&A"],
         purpose="Assembles the monthly management pack from Power BI reports for the CFO office to review.",
         platforms={"copilot_studio": 60, "claude_code": 20, "chatgpt": 20},
         reads=[("powerbi", "get_report"), ("sharepoint", "search_documents")],
         writes=[("sharepoint", "upload_document")], mode="human", extras=["snowflake", "outlook"]),
    dict(id="dsar-helper", n=5, names=["Data Subject Request Helper", "GDPR Request Assistant"], scope="team",
         teams=["Privacy"],
         purpose="Finds a person's records across HR and CRM for a data subject request and drafts the reply.",
         platforms={"copilot_studio": 60, "chatgpt": 40},
         reads=[("workday", "get_employee"), ("dynamics", "search_cases"), ("sharepoint", "search_documents")],
         writes=[("outlook", "create_draft")], mode="human", extras=["salesforce"]),
    dict(id="customs-prep", n=8, names=["Customs Declaration Assistant", "Export Paperwork Helper"], scope="site",
         teams=["Trade Compliance", "Supply Chain"],
         purpose="Prepares export declarations from invoices and packing lists; a broker submits them.",
         platforms={"copilot_studio": 50, "other": 30, "chatgpt": 20},
         reads=[("customs_portal", "get_declaration"), ("sap", "get_invoice")],
         writes=[("customs_portal", "submit_declaration")], mode="human", extras=["outlook"]),
    dict(id="esg-data", n=10, names=["ESG Data Collector", "CSRD Data Assistant", "Emissions Report Drafter"],
         scope="team", teams=["Sustainability"],
         purpose="Collects energy and emissions data per plant and drafts the CSRD submission for review.",
         platforms={"copilot_studio": 40, "claude_code": 30, "other": 30},
         reads=[("esg_hub", "get_emissions"), ("historian", "query_tags"), ("snowflake", "query_warehouse")],
         writes=[("esg_hub", "submit_report")], mode="human", extras=["sharepoint", "powerbi"]),
    dict(id="pricing-quote", n=20, names=["Pricing Assistant", "Quote Calculator", "Surcharge Helper",
         "Price Update Assistant"], scope="team", teams=["Inside Sales", "Key Accounts"],
         purpose="Calculates quotes with current alloy surcharges and updates the opportunity when the rep agrees.",
         platforms={"copilot_studio": 40, "chatgpt": 25, "claude_code": 20, "other": 15},
         reads=[("salesforce", "get_account"), ("sap", "get_material")],
         writes=[("salesforce", "update_opportunity")], mode="human", extras=["snowflake", "outlook"]),
    dict(id="supplier-onboarding", n=12, names=["Supplier Onboarding Assistant", "Vendor Setup Helper"],
         scope="office", teams=["Vendor Management"],
         purpose="Collects supplier documents and prepares the vendor record for master data to create.",
         platforms={"copilot_studio": 40, "n8n": 40, "other": 20},
         reads=[("sap", "get_vendor"), ("outlook", "list_messages")], writes=[("sap", "create_vendor")],
         mode="human", extras=["docusign", "coupa"]),
    dict(id="expense-check", n=15, names=["Expense Report Checker", "Travel Policy Assistant", "T&E Review Helper"],
         scope="office", teams=["AP", "Controlling"],
         purpose="Checks expense reports against the travel policy; an approver signs off the clean ones.",
         platforms={"copilot_studio": 45, "n8n": 35, "other": 20},
         reads=[("concur", "list_reports"), ("concur", "get_report")], writes=[("concur", "approve_report")],
         mode="human", extras=["outlook", "workday"]),

    # ---------- Engineering and data (mostly Claude Code) ----------
    dict(id="pr-review", n=45, names=["pr-reviewer", "code-review-agent", "review-bot", "pr-review-assistant"],
         scope="repo", teams=["Platform", "Product Engineering", "DevOps", "Data Platform"],
         purpose="Reviews pull requests and leaves review comments; an engineer decides whether to merge.",
         platforms={"claude_code": 90, "other": 10},
         reads=[("github", "list_pull_requests"), ("github", "get_pull_request"), ("github", "get_file")],
         writes=[("github", "create_review_comment")], mode="human", extras=["jira", "confluence"],
         local=["Read", "Grep"]),
    dict(id="internal-tools-dev", n=35, names=["tools-dev", "coding-agent", "feature-builder", "dev-assistant"],
         scope="repo", teams=["Platform", "Product Engineering", "Data Platform", "DevOps"],
         purpose="Implements small changes in internal tools and opens a pull request for review.",
         platforms={"claude_code": 100},
         reads=[("github", "get_file"), ("jira", "get_issue")], writes=[("github", "create_pull_request")],
         mode="human", extras=["confluence", "sentry"], local=["Read", "Grep", "Edit", "Bash"]),
    dict(id="dependency-updates", n=15, names=["dependency-updater", "deps-bump", "renovate-helper"], scope="repo",
         teams=["Platform", "DevOps"],
         purpose="Updates dependencies, runs the tests and opens a pull request with the changes.",
         platforms={"claude_code": 100},
         reads=[("github", "get_file"), ("github", "list_pull_requests")], writes=[("github", "create_pull_request")],
         mode="human", extras=["jira"], local=["Read", "Edit", "Bash"]),
    dict(id="incident-triage", n=18, names=["incident-triage", "on-call-assistant", "alert-summariser"], scope="team",
         teams=["DevOps", "Platform"],
         purpose="Summarises alerts and errors for the on-call engineer and opens a Jira issue when they agree.",
         platforms={"claude_code": 70, "n8n": 30},
         reads=[("datadog", "query_metrics"), ("pagerduty", "list_incidents"), ("sentry", "list_issues")],
         writes=[("jira", "create_issue")], mode="human", extras=["teams", "azure"], local=["Read"]),
    dict(id="release-notes", n=15, names=["release-notes", "changelog-writer", "release-notes-drafter"],
         scope="repo", teams=["Product Engineering", "Platform"],
         purpose="Drafts release notes from merged pull requests and Jira issues on a Confluence page.",
         platforms={"claude_code": 90, "other": 10},
         reads=[("github", "list_pull_requests"), ("jira", "search_issues")], writes=[("confluence", "update_page")],
         mode="human", extras=["teams"], local=["Read"]),
    dict(id="sql-helper", n=40, names=["SQL Helper", "warehouse-query-assistant", "Data Q&A", "Ask the Data Warehouse",
         "metrics-explorer"], scope="team", teams=["Analytics", "Data Platform", "Controlling", "Supply Chain"],
         purpose="Answers business questions with read-only SQL on the data warehouse.",
         platforms={"claude_code": 45, "chatgpt": 25, "copilot_studio": 15, "other": 15},
         reads=[("snowflake", "query_warehouse"), ("powerbi", "list_datasets")], writes=[], mode="none",
         extras=["teams", "gdrive"], local=["Read"]),
    dict(id="plc-docs", n=12, names=["plc-code-explainer", "automation-docs-agent", "scada-doc-writer"], scope="site",
         teams=["Process Engineering"],
         purpose="Explains and documents PLC and SCADA code from the automation repository.",
         platforms={"claude_code": 80, "other": 20},
         reads=[("github", "get_file")], writes=[], mode="none", extras=["teamcenter", "sharepoint"],
         local=["Read", "Grep"]),

    # ---------- Scheduled automations (write on their own) ----------
    dict(id="ap-invoice-capture", n=25, names=["AP Invoice Capture", "Invoice Inbox Processor", "Invoice Matching Bot",
         "PO Invoice Matcher"], scope="office", teams=["AP"],
         purpose="Reads supplier invoices from the AP inbox, matches them to POs and parks them for an AP clerk.",
         platforms={"n8n": 55, "other": 25, "copilot_studio": 20},
         reads=[("outlook", "list_messages"), ("outlook", "get_message"), ("sap", "get_purchase_order")],
         writes=[("sap", "park_invoice")], mode="auto", exception=0.85, extras=["sharepoint", "teams"]),
    dict(id="predictive-maintenance", n=25, names=["Vibration Alert Agent", "Predictive Maintenance Monitor",
         "Condition Monitoring Alerts", "Bearing Wear Watcher"], scope="line", teams=["Maintenance", "Process Engineering"],
         purpose="Watches sensor trends and raises a maintenance notification when a machine drifts out of range.",
         platforms={"n8n": 45, "other": 35, "claude_code": 20},
         reads=[("historian", "query_tags"), ("historian", "get_trend"), ("sap_pm", "get_equipment")],
         writes=[("sap_pm", "create_notification")], mode="auto", exception=0.75, extras=["teams"]),
    dict(id="kpi-digest", n=35, names=["OEE Daily Digest", "Production KPI Digest", "Scrap Rate Report",
         "Daily Output Summary"], scope="site", teams=["Production Planning", "Plant Operations"],
         pairs=[("Energy Usage Report", "Sustainability")],
         purpose="Posts the daily production KPIs (OEE, scrap, energy) to the plant's Teams channel.",
         platforms={"n8n": 40, "claude_code": 25, "other": 25, "copilot_studio": 10},
         reads=[("mes", "get_line_status"), ("historian", "query_tags"), ("snowflake", "query_warehouse")],
         writes=[("teams", "post_message")], mode="auto", exception=0.85, extras=["powerbi", "outlook"]),
    dict(id="finance-reports", n=15, names=[], scope="team", teams=[],
         pairs=[("Weekly Cash Report", "Treasury"), ("Cloud Cost Report", "DevOps"),
                ("Campaign Performance Report", "Marketing"), ("Open PO Report", "Sourcing"),
                ("Overdue Receivables Digest", "Controlling")],
         purpose="Builds a weekly report from the warehouse and posts it to the team's channel.",
         platforms={"n8n": 50, "claude_code": 30, "other": 20},
         reads=[("snowflake", "query_warehouse"), ("powerbi", "get_report")], writes=[("teams", "post_message")],
         mode="auto", exception=0.8, extras=["outlook", "gdrive"]),
    dict(id="market-brief", n=5, names=["Metals Market Brief", "LME Price Watch"], scope="team", teams=["Treasury"],
         purpose="Emails treasury and purchasing a morning brief on aluminium prices and FX.",
         platforms={"n8n": 60, "other": 40},
         reads=[("bloomberg", "get_quote")], writes=[("outlook", "send_email")], mode="auto", exception=0.6,
         extras=["snowflake"]),
    dict(id="learning-assign", n=10, names=["Mandatory Training Assigner", "Safety Training Scheduler"], scope="site",
         teams=["HR Shared Services", "HSE"],
         purpose="Assigns mandatory safety and compliance training to new and moved employees.",
         platforms={"n8n": 70, "other": 30},
         reads=[("workday", "get_employee"), ("lms", "list_courses")], writes=[("lms", "assign_course")],
         mode="auto", exception=0.9, extras=["outlook"]),
    dict(id="requisition-approval", n=15, names=["Requisition Auto-Approver", "Low-Value PO Approver",
         "Purchase Request Checker"], scope="office", teams=["Sourcing"],
         purpose="Approves purchase requisitions under the delegated limit that match a framework agreement.",
         platforms={"n8n": 50, "other": 30, "copilot_studio": 20},
         reads=[("coupa", "list_requisitions"), ("coupa", "get_requisition")], writes=[("coupa", "approve_requisition")],
         mode="auto", exception=0.6, extras=["sap", "outlook"]),
    dict(id="crm-updater", n=22, names=["CRM Activity Logger", "Meeting-to-CRM Sync", "Opportunity Note Taker"],
         scope="personal", teams=["Key Accounts", "Inside Sales"],
         purpose="Logs customer meetings and emails as Salesforce tasks after each meeting.",
         platforms={"copilot_studio": 45, "n8n": 35, "chatgpt": 20},
         reads=[("calendar", "list_events"), ("outlook", "list_messages"), ("salesforce", "get_account")],
         writes=[("salesforce", "create_task")], mode="auto", exception=0.45, extras=["teams"]),
    dict(id="leaver-access", n=6, names=["Leaver Access Cleanup", "Offboarding Access Remover"], scope="office",
         teams=["IAM"],
         purpose="Disables accounts of leavers on their last day, from the Workday termination feed.",
         platforms={"n8n": 50, "claude_code": 50},
         reads=[("workday", "get_employee"), ("entra_id", "get_user")], writes=[("entra_id", "disable_user")],
         mode="auto", exception=0.6, extras=["servicenow"], local=["Read"]),
    dict(id="incident-ack", n=6, names=["pagerduty-auto-ack", "noise-filter"], scope="team", teams=["DevOps"],
         purpose="Acknowledges known-noisy alerts so the on-call engineer is paged only for real incidents.",
         platforms={"claude_code": 60, "n8n": 40},
         reads=[("pagerduty", "list_incidents"), ("datadog", "list_monitors")],
         writes=[("pagerduty", "acknowledge_incident")], mode="auto", exception=0.4, extras=["jira"], local=["Read"]),
]
# fmt: on

# Repositories that Claude Code agent folders are named after (scope "repo").
REPOS = ["mes-gateway", "plant-portal", "quality-api", "pricing-service", "supplier-portal", "data-platform",
         "infra-live", "historian-sync", "customer-portal", "label-printing", "edi-integration", "warehouse-app",
         "forecasting", "maintenance-app", "hr-integrations", "design-system"]

# People. Each plant and office hires locally: Norwegian names at HQ and the Norwegian plants, Swedish in
# Gothenburg, Polish in Gdańsk, American in Houston and Singaporean in Singapore, with some mobility between them.
# None of these names appears in the other sample companies.
NAMES_BY_ORIGIN: dict[str, tuple[list[str], list[str]]] = {
    "no": (["Ingrid", "Lars", "Sofie", "Eirik", "Kari", "Magnus", "Silje", "Håkon", "Marte", "Sindre", "Ragnhild",
            "Torbjørn", "Ane", "Vegard", "Hilde", "Øystein", "Line", "Espen", "Tone", "Kristoffer", "Guro", "Jørgen",
            "Synnøve", "Petter", "Kjersti", "Anders", "Camilla", "Trond", "Ida", "Bjørnar", "Helene", "Stian", "Mona",
            "Erlend", "Thea", "Arne", "Linn", "Martin", "Siri", "Fredrik", "Nils", "Astrid", "Amira", "Yusuf"],
           ["Haugen", "Bakken", "Lie", "Moe", "Strand", "Dahl", "Solheim", "Aasen", "Berntsen", "Nygaard", "Rønning",
            "Eide", "Tangen", "Vik", "Sæther", "Lunde", "Myhre", "Hagen", "Brekke", "Kvam", "Fossum", "Ødegård",
            "Johnsen", "Aune", "Haddad", "Rahimi", "Halvorsen", "Bjerke", "Ruud", "Sunde"]),
    "se": (["Karin", "Johan", "Elin", "Björn", "Malin", "Oskar", "Linnea", "Gustav", "Emma", "Viktor"],
           ["Lindberg", "Sjöberg", "Wikström", "Holmgren", "Bergström", "Engström", "Nyström"]),
    "pl": (["Agnieszka", "Piotr", "Katarzyna", "Tomasz", "Magdalena", "Paweł", "Monika", "Krzysztof", "Anna",
            "Marcin"], ["Nowak", "Wójcik", "Mazur", "Krawczyk", "Kaczmarek", "Zając", "Dudek", "Wróbel"]),
    "us": (["Ashley", "Brandon", "Megan", "Tyler", "Jessica", "Carlos", "Rachel", "Kevin", "Maria", "Derek"],
           ["Miller", "Garcia", "Thompson", "Johnson", "Martinez", "Reed", "Coleman", "Brooks"]),
    "sg": (["Wei Ling", "Darren", "Priya", "Jun Hao", "Hui Min", "Ravi", "Siti", "Marcus"],
           ["Tan", "Lim", "Ng", "Iyer", "Goh", "Teo", "Rahman", "Chua"]),
}
SITE_ORIGIN = {"Gothenburg": "se", "Gdańsk": "pl", "Houston": "us", "Singapore": "sg"}

# Owners in another sample company's directory would merge with theirs (ADR 0020), so never reuse them.
TAKEN_NAMES_FROM = ["sample-company", "sample-logistics"]

PLATFORM_LABEL = {"copilot_studio": "Copilot", "chatgpt": "GPT", "gemini": "Gem", "n8n": "flow", "other": "",
                  "claude_code": ""}
USAGE = [("daily", 26), ("several_per_week", 20), ("weekly", 18), ("monthly", 9), ("burst_then_stopped", 8),
         ("dormant", 12), ("never_used", 7)]


def ascii_slug(s: str) -> str:
    s = unicodedata.normalize("NFKD", s.replace("ø", "o").replace("Ø", "O").replace("æ", "ae").replace("å", "a")
                              .replace("ł", "l")).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def pick(rng: random.Random, weighted: dict[str, int] | list[tuple[str, int]]) -> str:
    items = list(weighted.items()) if isinstance(weighted, dict) else weighted
    return rng.choices([x for x, _ in items], [w for _, w in items])[0]


def usage_activity(rng: random.Random, pattern: str, registered: int) -> dict:
    """Activity block for a usage pattern. Days are relative to the seed run."""
    r = registered - 1
    if pattern == "daily":
        return {"from_days_ago": min(r, 30), "sessions_per_day": rng.choice([[1, 2], [1, 3], [2, 4]])}
    if pattern == "several_per_week":
        return {"from_days_ago": min(r, 45), "every_days": 2, "sessions_per_day": [1, 2]}
    if pattern == "weekly":
        return {"from_days_ago": min(r, 70), "every_days": 7, "sessions_per_day": [1, 2]}
    if pattern == "monthly":
        return {"from_days_ago": min(r, 150), "every_days": 30, "sessions_per_day": [1, 1]}
    if pattern == "burst_then_stopped":
        until = rng.randint(14, max(14, min(60, r - 10)))
        return {"from_days_ago": min(r, until + rng.randint(5, 10)), "until_days_ago": until,
                "sessions_per_day": [1, 3]}
    if pattern == "dormant":
        until = rng.randint(45, max(45, r - 5))
        return {"from_days_ago": min(r, until + rng.randint(5, 15)), "until_days_ago": until,
                "sessions_per_day": [1, 2]}
    return {"from_days_ago": 0, "until_days_ago": 0, "sessions_per_day": [0, 0]}  # never_used


def registered_days(rng: random.Random, usage: str) -> int:
    if usage in ("dormant", "monthly"):
        return rng.randint(70, 300)
    if usage == "never_used":
        return rng.randint(3, 120)
    # Adoption grows: more agents were connected recently than a year ago.
    return int(rng.triangular(8, 300, 25))


class People:
    """Made-up people per team and site, so the same person owns several agents (as in real life)."""

    def __init__(self, rng: random.Random, taken: set[str]):
        self.rng = rng
        self.taken = set(taken)
        self.pools: dict[tuple[str, str], list[str]] = {}

    def _new(self, site: str) -> str:
        home = SITE_ORIGIN.get(site, "no")
        origin = home if self.rng.random() < 0.85 else self.rng.choice(list(NAMES_BY_ORIGIN))
        for attempt in range(200):
            if attempt == 50:
                origin = "no"  # this origin's names are used up
            firsts, lasts = NAMES_BY_ORIGIN[origin]
            name = f"{self.rng.choice(firsts)} {self.rng.choice(lasts)}"
            if name not in self.taken:
                self.taken.add(name)
                return name
        raise RuntimeError("Ran out of sample names: add more to NAMES_BY_ORIGIN")

    def pick(self, team: str, site: str, fresh: float = 0.3) -> str:
        pool = self.pools.setdefault((team, site), [])
        if not pool or (len(pool) < 12 and self.rng.random() < fresh):
            pool.append(self._new(site))
        return self.rng.choice(pool)


def make_name(rng: random.Random, uc: dict, name_base: str, platform: str, team: str, owner: str | None,
              site: str, line: int, repo: str) -> list[str]:
    """Candidate names, most natural first; the caller takes the first one not taken yet."""
    base = name_base
    scope = uc["scope"]
    first = (owner or "Former employee").split()[0]
    label = PLATFORM_LABEL[platform]
    cc = platform == "claude_code"
    if cc:  # Claude Code agents are named after their folder
        b = ascii_slug(base)
        if scope == "repo":
            c = [f"{repo}-{b}", f"{repo}-{b}-2"]
        elif scope in ("site", "line"):
            c = [f"{ascii_slug(site)}-{b}", f"{ascii_slug(site)}-{b}-{ascii_slug(team)}"]
        else:
            c = [b, f"{ascii_slug(team)}-{b}", f"{ascii_slug(first)}-{b}"]
        return c + [f"{c[0]}-v2", f"{c[0]}-v3"]
    if scope == "personal":
        c = [f"{first}'s {base}", f"{base} ({first} {owner.split()[-1][0]}.)" if owner else f"{base} (unowned)",
             f"{first}'s {base} ({team})"]
    elif scope == "line":
        c = [f"{base} – {site} Line {line}", f"{base} – {site} L{line} ({team})"]
    elif scope == "site":
        c = [f"{base} – {site}", f"{base} ({site})", f"{base} – {site} {team}"]
    elif scope == "office":
        c = [base, f"{base} – {site}", f"{base} ({team})", f"{base} – {site} {team}"]
    else:  # team
        c = [base, f"{base} ({team})", f"{base} – {site}", f"{base} – {site} ({team})"]
    # Some people put the platform in the name ("Ask HR Copilot", "Inbox Helper GPT"), never twice.
    if label and scope in ("team", "office", "personal") and label not in base and rng.random() < 0.2:
        c = [f"{c[0]} {label}"] + c
    return c + [f"{c[0]} v2", f"{c[0]} v3", f"{c[-1]} v2"]


def build() -> list[dict]:
    rng = random.Random(SEED)
    taken_people, taken_agent_names = set(), set()
    for ds in TAKEN_NAMES_FROM:
        data = json.loads((ROOT / "fixtures" / ds / "agents.json").read_text())
        taken_people |= {a["registration"].get("owner_name") for a in data["agents"]} - {None}
        taken_agent_names |= {a["registration"]["name"] for a in data["agents"]}
    people = People(rng, taken_people)

    slots = [uc for uc in USE_CASES for _ in range(uc["n"])]
    total = sum(n for _, n in FILES)
    assert len(slots) == total, f"use cases add up to {len(slots)}, want {total}"
    rng.shuffle(slots)

    agents: list[dict] = []
    names_used = set(taken_agent_names)
    keys_used: set[str] = set()
    for uc in slots:
        platform = pick(rng, uc["platforms"])
        cc = platform == "claude_code"
        if uc.get("pairs") and (not uc["names"] or rng.random() < 0.2):
            name_base, team = rng.choice(uc["pairs"])
        else:
            name_base, team = rng.choice(uc["names"]), rng.choice(uc["teams"])
        site = rng.choice(PRODUCTION_SITES if uc["scope"] in ("site", "line") else
                          OFFICE_SITES + PRODUCTION_SITES[:2] if uc["scope"] == "office" else ALL_SITES)
        usage = pick(rng, USAGE)
        owner_missing = rng.random() < (0.07 if usage in ("dormant", "never_used") else 0.02)
        owner = None if owner_missing else people.pick(team, site)
        if owner_missing and uc["scope"] == "personal":
            owner_hint = people.pick(team, site)  # the person who built it has left; the name still says whose it was
        else:
            owner_hint = owner
        name = next(x for x in make_name(rng, uc, name_base, platform, team, owner_hint, site, rng.randint(1, 6),
                                         rng.choice(REPOS)) if x not in names_used)
        names_used.add(name)

        # ----- What goes wrong, if anything (the realistic failure reasons) -----
        unused: list[str] = []
        if uc["extras"] and rng.random() < 0.17:
            unused = [rng.choice(uc["extras"])]  # added "just in case", never used (ACC-3)
            if len(uc["extras"]) > 1 and rng.random() < 0.25:
                unused = rng.sample(uc["extras"], 2)
        servers = list(dict.fromkeys([s for s, _ in uc["reads"]] + [s for s, _ in uc["writes"]]))
        # A connector exposes the read tools and the writes the job needs; about one in four is set up with every
        # tool the platform offers (broader than needed, but every tool counts as used once the server is used).
        def tools_for(server: str) -> list[str]:
            if rng.random() < 0.25:
                return list(CATALOG[server])
            needed = {t for s2, t in uc["writes"] if s2 == server}
            return [t for t, c in CATALOG[server].items() if c == R or t in needed]

        connectors = [{"server": s, "tools": tools_for(s)} for s in servers + [u for u in unused if u not in servers]]

        exception = False
        drift = False  # a write meant to be approved by a person runs on its own
        if uc["mode"] == "auto":
            write_approval = "autonomous"
            exception = rng.random() < uc["exception"]
        elif uc["mode"] == "human":
            drift = rng.random() < 0.05
            write_approval = "autonomous" if drift else "human"
        else:
            write_approval = None

        def step(server: str, tool: str, repeat: list[int]) -> dict:
            cls = CATALOG[server][tool]
            approval = "autonomous" if cls == R else write_approval
            s = ({"tool": f"mcp__{server}__{tool}", "approval": approval} if cc
                 else {"tool": tool, "connector": server, "class": cls, "approval": approval})
            s["repeat"] = repeat
            return s

        read_servers = {s for s, _ in uc["reads"]}
        routine = [step(s, t, [1, rng.randint(1, 3)]) for s, t in uc["reads"]]
        # A server used only for writes is written to every session, so it never looks unused.
        routine += [step(s, t, [0 if s in read_servers else 1, rng.randint(1, 2)]) for s, t in uc["writes"]]
        if cc:
            routine += [{"tool": t, "approval": "autonomous", "repeat": [0, 3]} for t in uc.get("local", ["Read"])]

        key = f"fjellvik-{ascii_slug(name)}"
        n = 2
        while key in keys_used:  # "X – Oslo" and "X (Oslo)" share a slug; session ids need unique keys
            key = f"fjellvik-{ascii_slug(name)}-{n}"
            n += 1
        keys_used.add(key)
        reg: dict = {"name": name, "purpose": uc["purpose"], "team_label": team, "platform": platform,
                     "connectors": connectors}
        if owner:
            reg["owner_name"] = owner
        if cc:
            reg["folder_name"] = key.removeprefix("fjellvik-")
            # Reads are commonly pre-allowed; a write is pre-allowed when it runs unattended (auto) or drifted.
            allowed = [f"mcp__{s}__{t}" for s, t in uc["reads"]][: rng.randint(0, 3)]
            if uc["mode"] == "auto" or (drift and rng.random() < 0.7):
                allowed += [f"mcp__{s}__{t}" for s, t in uc["writes"]]
            elif rng.random() < 0.03 and servers:
                allowed.append(f"mcp__{servers[0]}__*")  # a whole server pre-allowed for convenience (OVS-2)
            reg["allowed_tools"] = allowed
            if rng.random() < 0.01:
                reg["default_mode"] = "bypassPermissions"

        registered = registered_days(rng, usage)
        activity = {**usage_activity(rng, usage, registered), "routine": routine}
        agent: dict = {
            "key": key,
            "adapter": "claude_code" if cc else "generic",
            "_sample": {"use_case": uc["id"], "mode": uc["mode"], "usage": usage, "site": site,
                        "unused_connectors": sorted(unused), "drift": drift,
                        "exception": exception if uc["mode"] == "auto" else None},
            "registration": reg,
            "registered_days_ago": registered,
            "activity": activity,
        }
        if exception:
            granted = rng.randint(1, max(1, registered - 2))
            agent["exceptions"] = [{
                "tool_name": (f"mcp__{s}__{t}" if cc else t),
                "reason": EXCEPTION_REASONS.get(t, "Routine scheduled write, reviewed weekly by the owner."),
                "days_ago": granted,
            } for s, t in uc["writes"]]

        # ----- Governance state -----
        problem = bool(unused) or drift or (uc["mode"] == "auto" and not exception) or owner_missing \
            or reg.get("default_mode") == "bypassPermissions" or any(a.endswith("__*") for a in reg.get("allowed_tools", []))
        if usage == "never_used":
            approved = False  # connected, waiting for its first run and a review
        elif problem:
            approved = owner is not None and rng.random() < 0.35  # drifted after approval
        else:
            approved = owner is not None and rng.random() < 0.82
        if approved:
            agent["approved"] = {"days_ago": rng.randint(1, max(1, registered - 3))}
        elif problem and (drift or uc["mode"] == "auto") and rng.random() < 0.15:
            agent["flagged"] = True
        agents.append(agent)
    return agents


EXCEPTION_REASONS = {
    "post_message": "Posts only to the plant's own internal Teams channel. Low risk, reviewed in the monthly AI review.",
    "park_invoice": "Parks invoices only; an AP clerk posts every one. Agreed with the CFO office.",
    "create_notification": "Creates maintenance notifications only, never work orders; the planner triages them.",
    "send_email": "Internal distribution list only, no customer data. Approved by Treasury.",
    "assign_course": "Assigns only courses from the mandatory catalogue. Approved by HR and HSE.",
    "approve_requisition": "Only under NOK 25,000 and against an active framework agreement. Delegation of authority v4.",
    "create_task": "Writes only to the owner's own Salesforce tasks.",
    "disable_user": "Disables (never deletes) accounts on the HR leaving date. Approved by the CISO.",
    "acknowledge_incident": "Only for monitors on the agreed noise list; reviewed in the weekly on-call handover.",
}


def main() -> None:
    agents = build()
    start = 0
    for folder, count in FILES:
        part = agents[start:start + count]
        start += count
        data = {
            "_about": (
                f"SAMPLE DATA. Part of the agent portfolio of the fictional enterprise {COMPANY} "
                f"({folder}: {count} of {len(agents)} agents), generated by scripts/generate_sample_enterprise.py. "
                "Not real integration output and not market evidence. Loaded with source = fixture. The seed "
                "replays this activity through the real ingest code and policy engine; it never writes evidence "
                "directly. `_sample` fields are generator notes, ignored by the seed."
            ),
            "company": COMPANY,
            "governance_team": GOVERNANCE,
            "agents": part,
        }
        out = ROOT / "fixtures" / folder / "agents.json"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")

    c = collections.Counter
    problem = [a for a in agents if a["_sample"]["unused_connectors"] or a["_sample"]["drift"]
               or a["_sample"]["exception"] is False or "owner_name" not in a["registration"]]
    print(f"Wrote {len(agents)} agents for {COMPANY}")
    print(f"  platforms: {dict(c(a['registration']['platform'] for a in agents).most_common())}")
    print(f"  modes:     {dict(c(a['_sample']['mode'] for a in agents))}")
    print(f"  usage:     {dict(c(a['_sample']['usage'] for a in agents))}")
    print(f"  designed to fail a policy: {len(problem)} ({100 * len(problem) / len(agents):.0f}%), "
          f"unused connector {sum(bool(a['_sample']['unused_connectors']) for a in agents)}, "
          f"drift {sum(a['_sample']['drift'] for a in agents)}, "
          f"auto without exception {sum(a['_sample']['exception'] is False for a in agents)}, "
          f"no owner {sum('owner_name' not in a['registration'] for a in agents)}")
    print(f"  approved {sum('approved' in a for a in agents)}, flagged {sum(bool(a.get('flagged')) for a in agents)}, "
          f"owners {len({a['registration'].get('owner_name') for a in agents} - {None})}")


if __name__ == "__main__":
    main()
