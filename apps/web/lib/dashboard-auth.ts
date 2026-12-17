/**
 * Shared-password HTTP basic auth for the dashboard and read API (SC-S6). Any username is accepted;
 * it is used as the signed-in name on governance changes (ADR 0023).
 * Used by proxy.ts for every non-public path, and again inside each read route handler.
 * Fails closed: if DASHBOARD_PASSWORD is unset, nothing is allowed.
 */
import { createHash, timingSafeEqual } from "node:crypto";

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** The basic-auth username and password the browser sent, or null if there are none. */
function credentials(request: Request): { username: string; password: string } | null {
  const header = request.headers.get("authorization");
  const match = header ? /^Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(header) : null;
  if (!match) return null;
  const decoded = Buffer.from(match[1], "base64").toString("utf8");
  const sep = decoded.indexOf(":");
  if (sep < 0) return null;
  return { username: decoded.slice(0, sep), password: decoded.slice(sep + 1) };
}

export function isDashboardAuthorized(request: Request): boolean {
  const expected = process.env.DASHBOARD_PASSWORD;
  if (!expected) return false;
  const creds = credentials(request);
  if (!creds) return false;
  return timingSafeEqual(digest(creds.password), digest(expected));
}

/** Longest name kept, matching the `changed_by` limit on governance changes. */
export const MAX_SIGNED_IN_NAME = 80;

/**
 * The name the person typed as the username in the browser's login prompt, trimmed, or null if they
 * left it blank. Self-asserted: the shared password does not prove who someone is (ADR 0023).
 * Only call this on a request that passed `isDashboardAuthorized`.
 */
export function dashboardUsername(request: Request): string | null {
  const name = credentials(request)?.username.trim() ?? "";
  return name ? name.slice(0, MAX_SIGNED_IN_NAME) : null;
}

export function unauthorized(): Response {
  return new Response("Authentication required", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="Runa", charset="UTF-8"',
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}

/** Paths reachable without the dashboard password (agents authenticate with their own token). */
export function isPublicRequest(pathname: string, method: string): boolean {
  if (pathname === "/connect.md") return true;
  if (pathname === "/v1/events") return true;
  if (pathname === "/v1/runs") return true;
  if (pathname === "/v1/agents/self") return true;
  if (pathname === "/v1/agents" && method === "POST") return true;
  if (pathname === "/v1/people" && method === "POST") return true;
  return false;
}
