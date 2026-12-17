import { readFile } from "node:fs/promises";
import path from "node:path";
import { substituteHost } from "@/lib/config";

/**
 * GET /connect.md (no auth): the connect prompt (prompts/connect.md) with <host> filled in.
 * Read per request, so PUBLIC_BASE_URL is the runtime value, not the build-time one.
 */
export async function GET(): Promise<Response> {
  const file = path.join(process.cwd(), "prompts", "connect.md");
  const text = await readFile(file, "utf8");
  return new Response(substituteHost(text), {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
