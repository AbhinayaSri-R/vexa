/** The per-meeting Copilot. OWNER ONLY (anyone else gets the same 404 as for a meeting that does not exist).
 *
 *  GET  /api/meeting-copilot/{id}   this meeting's stored chat history, oldest first
 *  POST /api/meeting-copilot/{id}   { question, kind }: answer from THIS meeting's transcript and notes only,
 *                                   as a plain-text stream; the question and its complete answer are stored
 *
 *  The route holds no model key and builds no prompt: the post-meeting worker does both, because it holds the
 *  transcript, the speaker names, the notes and the history, and decides the times the answer cites. */
import type { NextRequest } from "next/server";
import { NOT_CONFIGURED, accessTo, configured, json, worker } from "../../meeting-postprocess/access";

export const dynamic = "force-dynamic";

const ID = /^\d{1,12}$/;
const KIND = /^[a-z]{3,20}$/;
const notFound = () => json({ error: "not_found", detail: "no such meeting" }, 404);

async function ownsIt(id: string): Promise<boolean> {
  const a = await accessTo(id);
  return a.allowed && a.owner;
}

/** The worker answers errors as `{ detail }`; hand the browser the same `{ error, detail }` shape as everywhere. */
async function failure(r: Response): Promise<Response> {
  const body = (await r.json().catch(() => null)) as { detail?: unknown } | null;
  const detail = typeof body?.detail === "string" ? body.detail : `the worker answered ${r.status}`;
  const status = r.status === 422 || r.status === 503 ? r.status : r.status === 404 ? 404 : 502;
  return json({ error: status === 502 ? "worker_error" : "unavailable", detail }, status);
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ID.test(id)) return json({ error: "bad_id", detail: "meeting id must be a number" }, 422);
  if (!configured()) return json({ error: "not_configured", detail: NOT_CONFIGURED }, 503);
  try {
    if (!(await ownsIt(id))) return notFound();
    const r = await worker(`/chat/${id}`);
    return r.ok ? json(await r.json()) : failure(r);
  } catch {
    return json({ error: "worker_unreachable", detail: "the meeting worker is not reachable" }, 502);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ID.test(id)) return json({ error: "bad_id", detail: "meeting id must be a number" }, 422);
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return json({ error: "bad_request", detail: "send application/json" }, 415);
  }
  if (!configured()) return json({ error: "not_configured", detail: NOT_CONFIGURED }, 503);
  const body = (await req.json().catch(() => null)) as { question?: unknown; kind?: unknown } | null;
  const question = typeof body?.question === "string" ? body.question.trim() : "";
  if (!question || question.length > 2000) return json({ error: "bad_request", detail: "ask a question of 1 to 2000 characters" }, 422);
  const kind = typeof body?.kind === "string" && KIND.test(body.kind) ? body.kind : "general";
  try {
    if (!(await ownsIt(id))) return notFound();
    const r = await worker(`/chat/${id}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question, kind }),
    });
    if (!r.ok || !r.body) return failure(r);
    return new Response(r.body, {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store", "X-Accel-Buffering": "no" },
    });
  } catch {
    return json({ error: "worker_unreachable", detail: "the meeting worker is not reachable" }, 502);
  }
}
