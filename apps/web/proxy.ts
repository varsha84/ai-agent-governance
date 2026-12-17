import { NextResponse, type NextRequest } from "next/server";
import { isDashboardAuthorized, isPublicRequest, unauthorized } from "@/lib/dashboard-auth";

/**
 * Next 16 request proxy (formerly middleware): the shared dashboard password (HTTP basic auth)
 * on every page and read endpoint (SC-S6). Agent-facing endpoints are public here and
 * authenticate with their own token. Read route handlers check the password again themselves.
 */
export function proxy(request: NextRequest) {
  if (isPublicRequest(request.nextUrl.pathname, request.method)) return NextResponse.next();
  if (!isDashboardAuthorized(request)) return unauthorized();

  // Some requests are answered by the .NET backend (dotnet/Runa.Api) when its address is set.
  if (isMovedToDotnet(request)) {
    const target = new URL(
      request.nextUrl.pathname + request.nextUrl.search,
      process.env.DOTNET_API_URL,
    );
    return NextResponse.rewrite(target);
  }

  return NextResponse.next();
}

/** True for the addresses the .NET backend has taken over. */
function isMovedToDotnet(request: NextRequest): boolean {
  if (!process.env.DOTNET_API_URL) return false;
  if (request.method !== "GET") return false;

  const path = request.nextUrl.pathname;

  // The list of agents.
  if (path === "/v1/agents") return true;

  // One agent's activity and evidence.
  return /^\/v1\/agents\/[^/]+\/(runs|evidence)$/.test(path);
}

export const config = {
  // Ingest paths are excluded here so their bodies (up to 10 MB) are never buffered by the proxy.
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|v1/events|v1/runs|v1/agents/self|connect\\.md).*)",
  ],
};
