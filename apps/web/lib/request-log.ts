/**
 * One JSON line per API request with the handler duration (SC-S2 reads these from the logs).
 * Never pass request bodies or tokens here.
 */
export function logRequest(fields: {
  route: string;
  status: number;
  started: number;
  hook_event?: string;
  agent_id?: string;
  error?: string;
}): void {
  if (process.env.TRAPPETARN_QUIET_LOGS === "1") return;
  const { started, ...rest } = fields;
  console.log(
    JSON.stringify({
      msg: "request",
      ...rest,
      duration_ms: Math.round((performance.now() - started) * 10) / 10,
    }),
  );
}
