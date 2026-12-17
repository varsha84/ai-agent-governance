/** Server-side configuration from environment variables (names in apps/web/README.md). */

/** The public origin of this deployment, without a trailing slash. */
export function publicBaseUrl(): string {
  const raw = process.env.PUBLIC_BASE_URL?.trim() || "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

/** Host (and port) of PUBLIC_BASE_URL, e.g. "trappetarn.example.com". */
export function publicHost(): string {
  try {
    return new URL(publicBaseUrl()).host;
  } catch {
    return "localhost:3000";
  }
}

export function agentUrl(agentId: string): string {
  return `${publicBaseUrl()}/agents/${agentId}`;
}

/**
 * Templates in packages/controls and prompts/ use "https://<host>" as a placeholder.
 * Replace the full origin first (so http://localhost works in dev), then any bare "<host>".
 */
export function substituteHost(text: string): string {
  return text.replaceAll("https://<host>", publicBaseUrl()).replaceAll("<host>", publicHost());
}
