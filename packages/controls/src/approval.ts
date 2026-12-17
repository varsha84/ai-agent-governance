/**
 * Claude Code approval matching (ingestion.md, "Inferring human approval (OVS-1)").
 */
import type { Approval, RawHookEvent } from "./types";

interface PendingCall {
  tool_use_id: string | null;
  tool_name: string | null;
  hasPermissionRequest: boolean;
  ran: boolean;
}

/**
 * `sessionEvents` are all raw hook events of one session in arrival order, normally including
 * `postToolUse`. Each PermissionRequest attaches to the most recent earlier PreToolUse with the same
 * tool name that has no PermissionRequest yet and hasn't already run. A run whose PreToolUse got a
 * PermissionRequest was human-approved; anything else (pre-allowed, auto mode) is autonomous.
 * Denied calls (by a person, the classifier or `-p`) never get a PostToolUse, so their PreToolUse keeps
 * its PermissionRequest and can't lend it to a later run.
 */
export function deriveApproval(sessionEvents: RawHookEvent[], postToolUse: RawHookEvent): Approval {
  const calls: PendingCall[] = [];
  const byId = new Map<string, PendingCall>();

  for (const ev of sessionEvents) {
    if (ev.session_id !== postToolUse.session_id) continue;
    switch (ev.hook_event) {
      case "PreToolUse": {
        const call: PendingCall = {
          tool_use_id: ev.tool_use_id,
          tool_name: ev.tool_name,
          hasPermissionRequest: false,
          ran: false,
        };
        calls.push(call);
        if (ev.tool_use_id) byId.set(ev.tool_use_id, call);
        break;
      }
      case "PermissionRequest": {
        for (let i = calls.length - 1; i >= 0; i--) {
          const c = calls[i]!;
          if (c.tool_name === ev.tool_name && !c.hasPermissionRequest && !c.ran) {
            c.hasPermissionRequest = true;
            break;
          }
        }
        break;
      }
      case "PostToolUse": {
        const isTarget =
          ev.id === postToolUse.id ||
          (postToolUse.tool_use_id !== null && ev.tool_use_id === postToolUse.tool_use_id);
        if (isTarget) {
          return decide(postToolUse, byId);
        }
        const call = ev.tool_use_id ? byId.get(ev.tool_use_id) : undefined;
        if (call) call.ran = true;
        break;
      }
      default:
        break;
    }
  }
  return decide(postToolUse, byId);
}

function decide(post: RawHookEvent, byId: Map<string, PendingCall>): Approval {
  const call = post.tool_use_id ? byId.get(post.tool_use_id) : undefined;
  return call?.hasPermissionRequest ? "human" : "autonomous";
}
