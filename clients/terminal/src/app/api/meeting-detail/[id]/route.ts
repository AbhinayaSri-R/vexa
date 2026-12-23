/** The meeting detail view's data, and speaker renames. OWNER ONLY: anyone else, a person who merely has the
 *  meeting shared with them included, gets the same 404 as for a meeting that does not exist.
 *
 *  GET  /api/meeting-detail/{id}
 *       the timed transcript lines (speaker names as renamed), the speakers, and the recording to play with
 *       its time origin. Everything comes from the post-meeting worker, which decides the times once so the
 *       page and the chat agree.
 *  POST /api/meeting-detail/{id}   (JSON body)
 *       { action: "rename", original: "<the transcript's own label>", display: "New name" | null }
 *       a display-only name: the stored transcript is never rewritten. null or blank removes it. */
import type { NextRequest } from "next/server";
import { NOT_CONFIGURED, accessTo, configured, json, worker } from "../../meeting-postprocess/access";

export const dynamic = "force-dynamic";

const ID = /^\d{1,12}$/;
const notFound = () => json({ error: "not_found", detail: "no such meeting" }, 404);

/** The meeting is the signed-in person's own; otherwise it might as well not exist. */
async function ownsIt(id: string): Promise<boolean> {
  const a = await accessTo(id);
  return a.allowed && a.owner;
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!ID.test(id)) return json({ error: "bad_id", detail: "meeting id must be a number" }, 422);
  if (!configured()) return json({ error: "not_configured", detail: NOT_CONFIGURED }, 503);
  try {
    if (!(await ownsIt(id))) return notFound();
    const r = await worker(`/detail/${id}`);
    if (r.status === 404) return notFound();
    if (!r.ok) return json({ error: "worker_error", detail: `the worker answered ${r.status}` }, 502);
    return json(await r.json());
  } catch {
    return json({ error: "worker_unreachable", detail: "the meeting worker is not reachable" }, 502);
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
  const body = (await req.json().catch(() => null)) as { action?: unknown; original?: unknown; display?: unknown } | null;
  if (!body || body.action !== "rename") return json({ error: "bad_request", detail: "action must be 'rename'" }, 422);
  if (typeof body.original !== "string" || body.original.length > 255
    || !(body.display === null || (typeof body.display === "string" && body.display.length <= 80))) {
    return json({ error: "bad_request", detail: "rename needs { original: string, display: string (80 at most) | null }" }, 422);
  }
  try {
    if (!(await ownsIt(id))) return notFound();
    const r = await worker(`/speakers/${id}`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ original: body.original, display: body.display }),
    });
    if (r.status === 404) return json({ error: "no_such_speaker", detail: "this meeting has no speaker by that name" }, 404);
    if (!r.ok) return json({ error: "worker_error", detail: `the worker answered ${r.status}` }, 502);
    return json({ ok: true });
  } catch {
    return json({ error: "worker_unreachable", detail: "the meeting worker is not reachable" }, 502);
  }
}
