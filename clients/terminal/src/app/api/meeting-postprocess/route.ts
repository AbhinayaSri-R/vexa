/** `GET /api/meeting-postprocess?ids=1,2,3` — status and title for several meetings (the Recorded lists).
 *  Only meetings the signed-in person may read are answered; the rest are simply absent. */
import type { NextRequest } from "next/server";
import { configured, json, readableIds, worker } from "./access";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const raw = (req.nextUrl.searchParams.get("ids") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (raw.some((s) => !/^\d{1,12}$/.test(s))) return json({ error: "bad_ids", detail: "ids must be numbers" }, 422);
  const ids = [...new Set(raw)].slice(0, 100);
  if (!configured() || !ids.length) return json({ items: [] });
  try {
    const allowed = await readableIds(ids);
    if (!allowed.length) return json({ items: [] });
    const r = await worker(`/postprocess?ids=${allowed.join(",")}`);
    if (!r.ok) return json({ items: [] });
    return json(await r.json());
  } catch {
    return json({ items: [] });          // a list of titles is a nicety: never break the page for it
  }
}
