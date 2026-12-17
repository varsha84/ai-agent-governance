export function jsonError(status: number, error: string): Response {
  return Response.json({ error }, { status });
}

export class BodyTooLarge extends Error {}

/**
 * Reads a request body as text, refusing anything over `maxBytes` (checked against the declared
 * length first, then the actual size). Content is never logged.
 */
export async function readBody(request: Request, maxBytes: number): Promise<string> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new BodyTooLarge();
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) throw new BodyTooLarge();
  return text;
}

/** Parses JSON, returning `undefined` on invalid input. */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * `?include_fixtures=`: sample agents are included unless the value is `0` or `false`.
 * The dashboard sends `true`/`false`; `0`/`1` is accepted too.
 */
export function includeFixturesParam(request: Request): boolean {
  const value = new URL(request.url).searchParams.get("include_fixtures");
  return value !== "0" && value !== "false";
}
