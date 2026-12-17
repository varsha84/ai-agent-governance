import type { AgentStatus, ControlId, Platform, PolicyStatus } from "@trappetarn/controls";

export const PLATFORM_LABEL: Record<Platform, string> = {
  claude_code: "Claude Code",
  chatgpt: "ChatGPT",
  copilot_studio: "Copilot Studio",
  gemini: "Gemini",
  n8n: "n8n",
  other: "Other",
};

export const PLATFORM_ORDER: Platform[] = [
  "claude_code",
  "chatgpt",
  "copilot_studio",
  "gemini",
  "n8n",
  "other",
];

export const AGENT_STATUS_LABEL: Record<AgentStatus, string> = {
  needs_fixes: "Needs fixes",
  waiting_for_data: "Waiting for a run",
  ready: "Ready",
  approved: "Approved",
  approved_with_issues: "Approved, issues open",
  flagged: "Flagged",
  retired: "Retired",
};

export const POLICY_STATUS_LABEL: Record<PolicyStatus, string> = {
  pass: "Passing",
  fail: "Failing",
  not_applicable: "Not applicable",
  no_data: "No data yet",
};

/** Short titles for the summary strip when only an ID is available (controls.md). */
export const POLICY_TITLE: Record<ControlId, string> = {
  "INV-1": "Agent has an owner",
  "OVS-1": "High-risk actions need human approval",
  "OVS-2": "No high-risk action is pre-allowed",
  "ACC-3": "No unused connectors",
  "CFG-1": "Configuration matches what was screened",
  "INS-1": "Instructions pass AI review",
};

const FRAMEWORK_LABEL: Record<string, string> = {
  eu_ai_act: "EU AI Act",
  iso_27001: "ISO/IEC 27001",
  iso_42001: "ISO/IEC 42001",
  owasp_llm: "OWASP LLM Top 10",
  nis2: "NIS2",
  gdpr: "GDPR",
  dora: "DORA",
};

export function frameworkLabel(framework: string) {
  return FRAMEWORK_LABEL[framework] ?? framework;
}

export const IDLE_DAYS = 30;

/** An open owner request older than this is shown as Overdue (Open employee tasks, Overview). */
export const OVERDUE_DAYS = 7;
export const DAY_MS = 24 * 60 * 60 * 1000;

export function daysSince(isoTime: string | null, now: number) {
  if (!isoTime) return null;
  return (now - new Date(isoTime).getTime()) / 86_400_000;
}

export function relativeTime(isoTime: string | null, now: number): string {
  if (!isoTime) return "Never";
  const diff = Math.max(0, now - new Date(isoTime).getTime());
  const s = Math.round(diff / 1000);
  if (s < 10) return "Just now";
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "1 day ago" : `${d} days ago`;
}

function sameDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** "14:02" today, "19 Nov 14:02" otherwise. */
export function shortTime(isoTime: string, now: number, withSeconds = false): string {
  const d = new Date(isoTime);
  const time = d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
  });
  if (sameDay(d, new Date(now))) return time;
  const date = d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return `${date} ${time}`;
}

export function fullDate(isoTime: string): string {
  return new Date(isoTime).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** "mcp__mail__send_email" -> "send_email". Other names are returned as they are. */
export function shortToolName(toolName: string): string {
  if (!toolName.startsWith("mcp__")) return toolName;
  const parts = toolName.split("__");
  return parts.length >= 3 ? parts.slice(2).join("__") : toolName;
}

/** Display names for connector servers whose plain title case reads wrong ("sap" -> "SAP"). */
const CONNECTOR_NAME: Record<string, string> = {
  sap: "SAP",
  sap_pm: "SAP PM",
  mes: "MES",
  ehs: "EHS",
  qms: "QMS",
  tms: "TMS",
  lms: "LMS",
  erp: "ERP",
  kb: "Knowledge base",
  esg_hub: "ESG Hub",
  gdrive: "Google Drive",
  drive: "Google Drive",
  github: "GitHub",
  hubspot: "HubSpot",
  linkedin: "LinkedIn",
  powerbi: "Power BI",
  pagerduty: "PagerDuty",
  servicenow: "ServiceNow",
  docusign: "DocuSign",
  entra_id: "Entra ID",
  dynamics: "Dynamics 365",
  dynamics365: "Dynamics 365",
  sharepoint: "SharePoint",
  teamcenter: "Teamcenter",
  mail: "Email",
};

/**
 * A connector server as people know it: "claude_ai_Gmail" -> "Gmail", "customs_portal" -> "Customs portal".
 * Claude.ai's built-in connectors carry a `claude_ai_` prefix that means nothing to a reader.
 */
export function connectorLabel(server: string): string {
  const bare = server.replace(/^claude_ai_/, "");
  const known = CONNECTOR_NAME[bare.toLowerCase()];
  if (known) return known;
  const words = bare.replace(/[_-]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
