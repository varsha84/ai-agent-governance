import { afterAll, describe } from "vitest";
import { closeDb, sql } from "@/lib/db";

export const hasDatabase = Boolean(process.env.DATABASE_URL);

/** `describe` for tests that need the throwaway test database; skipped without DATABASE_URL. */
export const describeDb = hasDatabase ? describe : describe.skip;

export function closeDbAfterAll() {
  afterAll(async () => {
    if (hasDatabase) await closeDb();
  });
}

export const BASE = "https://trappetarn.test";
export const DASHBOARD_AUTH = `Basic ${Buffer.from("anyone:test-dashboard-password").toString("base64")}`;

let ipCounter = 0;
/** A fresh client IP per call, so the registration rate limit doesn't trip across tests. */
export function freshIp(): string {
  ipCounter += 1;
  return `10.0.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`;
}

export function registration(overrides: Record<string, unknown> = {}) {
  return {
    name: "Invoice triage",
    owner_name: "Ana",
    purpose: "Sorts supplier invoices and emails finance",
    team_label: "Team Fjord",
    show_in_demo: true,
    folder_name: "invoice-triage",
    connectors: [{ server: "mail", tools: ["send_email", "list_messages"] }],
    allowed_tools: ["mcp__mail__send_email"],
    default_mode: null,
    scheduled_tasks: [{ name: "morning-triage", schedule: "weekdays 08:00" }],
    ...overrides,
  };
}

export function jsonRequest(
  method: string,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Request {
  return new Request(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

export function hookEvent(
  token: string,
  event: Record<string, unknown> | string,
  extraHeaders: Record<string, string> = {},
): Request {
  return jsonRequest("POST", "/v1/events", event, {
    "X-Runa-Token": token,
    ...extraHeaders,
  });
}

export function dashboardGet(path: string, auth: string | null = DASHBOARD_AUTH): Request {
  return new Request(`${BASE}${path}`, { headers: auth ? { Authorization: auth } : {} });
}

export function params<T extends Record<string, string>>(value: T) {
  return { params: Promise.resolve(value) };
}

/** Every text, text[] and jsonb column of every table in the public schema that contains `needle`. */
export async function columnsContaining(needle: string): Promise<string[]> {
  const db = sql();
  const columns = await db`select table_name, column_name from information_schema.columns
    where table_schema = 'public'
      and (data_type in ('text', 'character varying', 'jsonb', 'json')
           or (data_type = 'ARRAY' and udt_name in ('_text', '_varchar')))`;
  const hits: string[] = [];
  for (const { table_name, column_name } of columns) {
    const [row] = await db.unsafe(
      `select count(*)::int as n from "${table_name}" where "${column_name}"::text like $1`,
      [`%${needle}%`],
    );
    if (row.n > 0) hits.push(`${table_name}.${column_name}`);
  }
  return hits;
}
