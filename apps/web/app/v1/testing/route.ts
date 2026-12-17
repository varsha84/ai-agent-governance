import type { TestingListResponse, TestingUpdateResponse } from "@trappetarn/controls";
import { isDashboardAuthorized, unauthorized } from "@/lib/dashboard-auth";
import { BodyTooLarge, jsonError, parseJson, readBody } from "@/lib/http";
import { testingList, updateTesting, validateTestingUpdate } from "@/lib/testing";

const MAX_BODY_BYTES = 4 * 1024;

/** GET /v1/testing: the three testing types and which are switched on (ADR 0010). */
export async function GET(request: Request): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  const body: TestingListResponse = { testing: await testingList() };
  return Response.json(body);
}

/**
 * PUT /v1/testing: switch static screening or runtime monitoring on or off. Appends a
 * testing_settings row, writes `grc` evidence and re-screens every agent.
 */
export async function PUT(request: Request): Promise<Response> {
  if (!isDashboardAuthorized(request)) return unauthorized();
  let text: string;
  try {
    text = await readBody(request, MAX_BODY_BYTES);
  } catch (err) {
    if (err instanceof BodyTooLarge) return jsonError(413, "Body is too large");
    throw err;
  }
  const parsed = parseJson(text);
  if (parsed === undefined) return jsonError(400, "Body must be valid JSON");
  const validation = validateTestingUpdate(parsed);
  if (!validation.ok) return jsonError(400, validation.error);

  const { agents_rescreened } = await updateTesting(validation.value);
  const testing = (await testingList()).find(
    (t) => t.testing_type === validation.value.testing_type,
  )!;
  const body: TestingUpdateResponse = { testing, agents_rescreened };
  return Response.json(body);
}
