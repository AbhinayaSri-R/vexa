/** Client side of `/api/meeting-copilot/{id}`: this meeting's stored chat, and asking it a question. */
import type { MeetingKind } from "./meetingType";

export type Msg = { id?: number; role: "user" | "assistant"; content: string };

/** A failed call, carrying the status so a caller can tell "not yours" (404) from "try again". */
export class ApiFail extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function detailOf(r: Response): Promise<string> {
  const b = (await r.json().catch(() => ({}))) as { detail?: string };
  return b.detail || `request failed (${r.status})`;
}

/** The stored history, oldest first. Throws `ApiFail`. */
export async function loadHistory(id: string): Promise<Msg[]> {
  const r = await fetch(`/api/meeting-copilot/${encodeURIComponent(id)}`, { cache: "no-store" });
  if (!r.ok) throw new ApiFail(r.status, await detailOf(r));
  const b = (await r.json()) as { messages?: Msg[] };
  return b.messages ?? [];
}

/** Ask meeting `id`; `onText` receives the answer so far as it streams. Resolves with the full answer and throws
 *  `ApiFail` carrying the server's own explanation when the request fails. The server stores the question and the
 *  COMPLETE answer together, so a cut-off answer leaves no trace in the history. */
export async function streamAnswer(
  id: string, question: string, kind: MeetingKind, onText?: (soFar: string) => void,
): Promise<string> {
  const r = await fetch(`/api/meeting-copilot/${encodeURIComponent(id)}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
    body: JSON.stringify({ question, kind }),
  });
  if (!r.ok || !r.body) throw new ApiFail(r.status, await detailOf(r));
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let acc = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    acc += decoder.decode(value, { stream: true });
    onText?.(acc);
  }
  if (!acc.trim()) throw new ApiFail(502, "The model returned no text.");
  return acc;
}
