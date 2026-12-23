/** Shared by the meeting-postprocess routes: who may see a meeting, and the call to the worker.
 *
 *  The worker does not know people; it answers for any meeting id it is asked about. So every route here
 *  first asks the GATEWAY, with the signed-in person's own key, whether that person can read the meeting
 *  (the gateway answers 404 for a meeting that is not theirs), and only then calls the worker. */
import { resolveApiKey } from "../proxyAuth";

const GATEWAY_URL = (process.env.GATEWAY_URL || "http://127.0.0.1:18056").replace(/\/$/, "");
export const WORKER_URL = (process.env.POSTPROCESS_URL || "").replace(/\/$/, "");
const WORKER_TOKEN = process.env.POSTPROCESS_TOKEN || "";

export const NOT_CONFIGURED = "Post-meeting processing is not set up: the terminal has no POSTPROCESS_URL / POSTPROCESS_TOKEN.";

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status, headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" },
  });
}

async function keyHeaders(): Promise<Record<string, string>> {
  const key = await resolveApiKey();
  return key ? { "X-API-Key": key } : {};
}

export interface Access { allowed: boolean; owner: boolean }

/** May this person read meeting `id`, and is it theirs? Only the owner may change anything. */
export async function accessTo(id: string): Promise<Access> {
  const headers = await keyHeaders();
  const [m, me] = await Promise.all([
    fetch(`${GATEWAY_URL}/meetings/${id}`, { headers, cache: "no-store" }),
    fetch(`${GATEWAY_URL}/auth/me`, { headers, cache: "no-store" }),
  ]);
  if (!m.ok) return { allowed: false, owner: false };
  const row = (await m.json().catch(() => ({}))) as { user_id?: number };
  const who = me.ok ? ((await me.json().catch(() => ({}))) as { user_id?: number }) : {};
  return { allowed: true, owner: typeof row.user_id === "number" && row.user_id === who.user_id };
}

/** Of these meeting ids, the ones this person may read: one page of their own list, then a single check
 *  for each id that page did not hold (capped), so an older meeting still resolves. */
export async function readableIds(ids: string[]): Promise<string[]> {
  const headers = await keyHeaders();
  const known = new Set<string>();
  const r = await fetch(`${GATEWAY_URL}/meetings?limit=100`, { headers, cache: "no-store" });
  if (r.ok) {
    const body = (await r.json().catch(() => ({}))) as { meetings?: { id: number | string }[] };
    for (const m of body.meetings ?? []) known.add(String(m.id));
  }
  const missing = ids.filter((i) => !known.has(i)).slice(0, 20);
  const checked = await Promise.all(missing.map(async (i) => ((await accessTo(i)).allowed ? i : null)));
  for (const i of checked) if (i) known.add(i);
  return ids.filter((i) => known.has(i));
}

export function worker(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${WORKER_URL}${path}`, {
    ...init, cache: "no-store",
    headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${WORKER_TOKEN}` },
  });
}

export const configured = (): boolean => Boolean(WORKER_URL && WORKER_TOKEN);
