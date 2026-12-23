/** One meeting's post-meeting result.
 *
 *  GET  /api/meeting-postprocess/{id}
 *       the stored result, or `{ status: "none" }` when the worker has not queued the meeting yet.
 *  POST /api/meeting-postprocess/{id}   (owner only; JSON body)
 *       { action: "retry" }                         make the result again
 *       { action: "tick", item: "a1", done: true }  tick or untick one action item; saved
 */
import type { NextRequest } from "next/server";
import { NOT_CONFIGURED, accessTo, configured, json, worker } from "../access";

export const dynamic = "force-dynamic";

const ID = /^\d{1,12}$/;
const ITEM = /^[a-z]\d{1,3}$/;

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ID.test(id)) return json({ error: "bad_id", detail: "meeting id must be a number" }, 422);
  if (!configured()) return json({ error: "not_configured", detail: NOT_CONFIGURED }, 503);
  try {
    if (!(await accessTo(id)).allowed) return json({ error: "not_found", detail: "no such meeting" }, 404);
    const r = await worker(`/postprocess/${id}`);
    if (r.status === 404) return json({ status: "none" });
    if (!r.ok) return json({ error: "worker_error", detail: `the worker answered ${r.status}` }, 502);
    return json(await r.json());
  } catch {
    return json({ error: "worker_unreachable", detail: "the post-meeting worker is not reachable" }, 502);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ID.test(id)) return json({ error: "bad_id", detail: "meeting id must be a number" }, 422);
  // A JSON content type cannot be sent cross-site without a preflight: a cheap guard against a forged form post.
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return json({ error: "bad_request", detail: "send application/json" }, 415);
  }
  if (!configured()) return json({ error: "not_configured", detail: NOT_CONFIGURED }, 503);
  const body = (await req.json().catch(() => null)) as { action?: unknown; item?: unknown; done?: unknown } | null;
  if (!body) return json({ error: "bad_request", detail: "expected a JSON body" }, 400);
  try {
    const access = await accessTo(id);
    if (!access.allowed) return json({ error: "not_found", detail: "no such meeting" }, 404);
    if (!access.owner) return json({ error: "forbidden", detail: "only the meeting's owner can change its result" }, 403);

    if (body.action === "retry") {
      const r = await worker(`/postprocess/${id}/retry`, { method: "POST" });
      if (r.status === 409) return json({ error: "not_queueable", detail: "this meeting cannot be queued right now" }, 409);
      return r.ok ? json({ queued: true }) : json({ error: "worker_error", detail: `the worker answered ${r.status}` }, 502);
    }
    if (body.action === "tick") {
      if (typeof body.item !== "string" || !ITEM.test(body.item) || typeof body.done !== "boolean") {
        return json({ error: "bad_request", detail: "tick needs { item: 'a1', done: true|false }" }, 422);
      }
      const r = await worker(`/postprocess/${id}/action-items/${body.item}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ done: body.done }),
      });
      if (r.status === 404) return json({ error: "not_found", detail: "no such action item" }, 404);
      return r.ok ? json(await r.json()) : json({ error: "worker_error", detail: `the worker answered ${r.status}` }, 502);
    }
    return json({ error: "bad_request", detail: "action must be 'retry' or 'tick'" }, 422);
  } catch {
    return json({ error: "worker_unreachable", detail: "the post-meeting worker is not reachable" }, 502);
  }
}
