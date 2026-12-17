import { createHash, randomBytes } from "node:crypto";

/** Agent ingest token: "tt_" + 32 random bytes, base64url. Only its hash is stored (SC-S4). */
export function generateToken(): string {
  return `tt_${randomBytes(32).toString("base64url")}`;
}

/**
 * ADR 0016: a person's plugin token, "tp_" + 32 random bytes. It reports every folder the person
 * works in; only its hash is stored (people.token_hash).
 */
export function generatePersonToken(): string {
  return `tp_${randomBytes(32).toString("base64url")}`;
}

export function isPersonToken(token: string): boolean {
  return token.startsWith("tp_");
}

/** sha256 hex, stored in agents.token_hash. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/**
 * ADR 0019: header that carries an agent or person token. Clients send it instead of
 * `Authorization: Bearer`, because proxies that inject their own credentials for this host (e.g. a
 * cloud session's network secret holding the dashboard password) replace the Authorization header.
 */
export const TOKEN_HEADER = "x-runa-token";

/**
 * The caller's token: from X-Runa-Token, else from `Authorization: Bearer` (hooks written before
 * ADR 0019 still send that), else null.
 */
export function requestToken(request: Request): string | null {
  const custom = request.headers.get(TOKEN_HEADER)?.trim();
  if (custom) return /^\S+$/.test(custom) ? custom : null;
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match ? match[1] : null;
}
