/** History contains prompt text. Watchers cannot read it or resume a session. */
import { type AgentController, continueHistory, continueTimedOut, CONTINUE_SESSION_ID, type ContinueOptions, resumeTimedOut, type HistoryFault, type StoreOptions } from "../core/index.ts";
import { continuesTargetForAgent } from "../../../packages/protocol/continues.ts";
import { isSessionHistoryAgent } from "../panes/session-history.ts";
import { badRequest, jsonResponse, readJsonObject } from "../platform/http.ts";
import { errorResponse } from "../herdr/worded-errors.ts";

export const SESSION_HISTORY_PATH = "/api/sessions/history";
export const SESSION_RESUME_PATH = "/api/sessions/resume";
export const SESSION_CONTINUE_PATH = "/api/sessions/continue";

const CLAUDE_SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STORE_KEY = /^[0-9a-f]{24}$/;

type HistoryOptions = StoreOptions & { readOnly: boolean; agents: AgentController };

function failure({ status, error }: HistoryFault): Response {
  return jsonResponse({ error }, status, error.code === "session_history_busy" ? { "retry-after": "1", "cache-control": "no-store" } : {});
}

export async function handleSessionHistoryRequest(request: Request, url: URL, options: HistoryOptions): Promise<Response> {
  if (request.method !== "GET") return badRequest("method_not_allowed", "use GET");
  if (options.readOnly) return jsonResponse({ error: { code: "read_only", message: "this device can only watch" } }, 403);
  const workspaceId = url.searchParams.get("workspace_id") ?? "";
  if (workspaceId === "") return badRequest("missing_workspace_id", "workspace_id is required");
  const agent = url.searchParams.get("agent") ?? "";
  if (!isSessionHistoryAgent(agent)) return badRequest("invalid_agent", "agent must name an agent whose sessions are listed");
  const paneId = url.searchParams.get("pane_id");
  if (paneId === "") return badRequest("invalid_pane_id", "pane_id must name a pane");
  try {
    const result = await options.agents.history({ workspaceId, paneId, agent }, options);
    return "status" in result ? failure(result) : jsonResponse(result, 200, { "cache-control": "no-store" });
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * How long a resume's request is kept open, in seconds from its start (holdOpen). The resume answers
 * by RESUME_ANSWER_MS, before Bun would drop it with nothing said: herdr's calls each have a limit,
 * but enough of them (the start of its Claude: 10 s of retries of a shell not up yet, then one
 * agent.start of up to 60 s; the check of the store it came up on; reads around them) add up past any
 * one budget. Bun takes at most 255; the PC proxy waits 165 s (machine-routing.ts slowMachinePath).
 */
export const RESUME_BUDGET_S = 150;
const RESUME_ANSWER_MS = (RESUME_BUDGET_S - 10) * 1000;

export async function handleSessionResumeRequest(request: Request, options: HistoryOptions & { holdOpen?: (seconds: number) => void; deadline?: Promise<void> }): Promise<Response> {
  if (request.method !== "POST") return badRequest("method_not_allowed", "use POST");
  if (options.readOnly) return jsonResponse({ error: { code: "read_only", message: "this device can only watch" } }, 403);
  const body = await readJsonObject<{ workspace_id?: unknown; pane_id?: unknown; agent?: unknown; session_id?: unknown; store_key?: unknown }>(request);
  if (body instanceof Response) return body;
  // after the body is read: a timeout given before it is dropped as it is read
  options.holdOpen?.(RESUME_BUDGET_S);
  if (typeof body.workspace_id !== "string" || body.workspace_id === "") return badRequest("missing_workspace_id", "workspace_id is required");
  if (typeof body.pane_id !== "string" || body.pane_id === "") return badRequest("invalid_pane_id", "pane_id must name the pane the list came from");
  if (body.agent !== "claude") return badRequest("invalid_agent", "only a Claude session is resumed here");
  if (typeof body.session_id !== "string" || !CLAUDE_SESSION.test(body.session_id)) return badRequest("invalid_session_id", "session_id must be a Claude session id");
  if (typeof body.store_key !== "string" || !STORE_KEY.test(body.store_key)) return badRequest("invalid_store_key", "store_key must be the key the list gave");
  let late = false;
  const work = options.agents.resume({
    workspace_id: body.workspace_id, pane_id: body.pane_id, agent: body.agent, session_id: body.session_id, store_key: body.store_key,
  }, options, () => late).then(result => "status" in result ? failure(result) : jsonResponse(result), errorResponse);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const due = options.deadline ?? new Promise<void>((resolve) => { timer = setTimeout(resolve, RESUME_ANSWER_MS); });
  const deadline = due.then(() => { late = true; return failure(resumeTimedOut()); });
  try { return await Promise.race([work, deadline]); } finally { clearTimeout(timer); }
}

/**
 * POST /api/sessions/continue (SessionContinueRequest): hands off an agent session to a different agent via
 * `continues resume <id> --in <target> --no-tui` in a fresh tab of `workspace_id` (core/session-history.ts continueHistory).
 */
export async function handleSessionContinueRequest(request: Request, options: { readOnly: boolean; holdOpen?: (seconds: number) => void; deadline?: Promise<void> } & ContinueOptions): Promise<Response> {
  if (request.method !== "POST") return badRequest("method_not_allowed", "use POST");
  if (options.readOnly) return jsonResponse({ error: { code: "read_only", message: "this device can only watch" } }, 403);
  const body = await readJsonObject<{ workspace_id?: unknown; target?: unknown; pane_id?: unknown; session?: unknown }>(request);
  if (body instanceof Response) return body;
  options.holdOpen?.(RESUME_BUDGET_S);
  if (typeof body.workspace_id !== "string" || body.workspace_id === "") return badRequest("missing_workspace_id", "workspace_id is required");
  if (typeof body.target !== "string" || body.target === "") return badRequest("invalid_target", "target is required");
  const continuesTarget = continuesTargetForAgent(body.target);
  if (continuesTarget === null) return badRequest("invalid_target", "continues does not support that target agent");
  if (body.pane_id !== undefined && (typeof body.pane_id !== "string" || body.pane_id === "")) return badRequest("invalid_pane_id", "pane_id must name a pane");
  let session: { agent: string; id: string; cwd?: string | null } | null = null;
  if (body.session !== undefined) {
    if (body.session === null || typeof body.session !== "object" || Array.isArray(body.session)) return badRequest("invalid_session", "session must be an object");
    const raw = body.session as { agent?: unknown; id?: unknown; cwd?: unknown };
    if (typeof raw.agent !== "string" || raw.agent === "" || typeof raw.id !== "string" || !CONTINUE_SESSION_ID.test(raw.id)) {
      return badRequest("invalid_session", "session.agent and a valid session.id are required");
    }
    if (raw.cwd !== undefined && raw.cwd !== null && typeof raw.cwd !== "string") return badRequest("invalid_session", "session.cwd must be a string");
    session = { agent: raw.agent, id: raw.id, ...(raw.cwd !== undefined ? { cwd: raw.cwd } : {}) };
  }
  if (body.pane_id === undefined && session === null) return badRequest("missing_session", "pane_id or session is required");
  let late = false;
  const work = continueHistory({ workspaceId: body.workspace_id, targetKind: body.target, continuesTarget, paneId: body.pane_id as string | undefined, session }, options, () => late)
    .then(result => "status" in result ? failure(result) : jsonResponse(result), errorResponse);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const due = options.deadline ?? new Promise<void>((resolve) => { timer = setTimeout(resolve, RESUME_ANSWER_MS); });
  const deadline = due.then(() => { late = true; return failure(continueTimedOut()); });
  try { return await Promise.race([work, deadline]); } finally { clearTimeout(timer); }
}
