"use client";
/** AddBotForm — send the Vexa bot into a meeting from a pasted link, with the transcription language.
 *
 *  This is the form that used to sit at the top of the Terminal's Meetings list, lifted out unchanged so the
 *  Meetings hub's "+ Add" pop-up can use the very same call (POST /api/bots through the authed proxy) and the same
 *  messages. */
import { useState } from "react";
import { readApiFailure } from "../data/apiClient";
import { resolveJoinError, type ServiceDenialPresentation } from "./serviceDenial";
import { ServiceDenialPanel } from "./ServiceDenialPanel";
import { refreshMeetings } from "./liveMeetings";
import { defaultBotName } from "./defaultBotName";
import { parseMeetingInput } from "./meetingId";
import { getJitsiHosts } from "./jitsiHosts";
import { SpawnLanguagePicker } from "./TranscriptionLanguagePicker";
import { DEFAULT_CHOICE, choiceProblem, languageSpawnFields, type LanguageChoice } from "./transcriptionLanguage";

export function AddBotForm({ onSent }: { onSent?: () => void }) {
  const [url, setUrl] = useState("");
  const [sent, setSent] = useState<null | "sending" | "ok" | "err">(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [denial, setDenial] = useState<ServiceDenialPresentation | null>(null);
  const [language, setLanguage] = useState<LanguageChoice>(DEFAULT_CHOICE);

  const addBot = async () => {
    const u = url.trim();
    if (!u || sent === "sending") return;
    // Parse + validate the pasted link/id against the platform formats (mirrors join-form).
    const parsed = parseMeetingInput(u, await getJitsiHosts());
    if (!parsed) { setSent("err"); setErrMsg("That doesn't look like a Meet / Zoom / Teams / Jitsi link."); setDenial(null); setTimeout(() => setSent(null), 5000); return; }
    // An unfinished language pick stays on screen with its own hint; the link and the pick are kept.
    const languageProblem = choiceProblem(language);
    if (languageProblem) { setSent("err"); setErrMsg(languageProblem); setDenial(null); return; }
    setSent("sending"); setErrMsg(null); setDenial(null);
    let refused = false;
    try {
      // POST /bots through the authed gateway proxy (X-API-Key injected server-side from the cookie token).
      const r = await fetch("/api/bots", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform: parsed.platform, native_meeting_id: parsed.native_meeting_id, meeting_url: u, bot_name: defaultBotName(), ...languageSpawnFields(language) }),
      });
      if (r.ok) {
        setSent("ok"); setUrl(""); setLanguage(DEFAULT_CHOICE);
        // The list has no background poll, so force a re-fetch now and again as the bot
        // transitions requested → joining → active (else the meeting only shows on reload).
        refreshMeetings(); setTimeout(refreshMeetings, 2000); setTimeout(refreshMeetings, 6000);
        onSent?.();
      } else {
        // Surface the REAL reason, not a generic "bad link" (the cap/dup/auth cases are common).
        setSent("err");
        if (r.status === 429) { setErrMsg("You're at your meeting limit — stop one first."); }
        else if (r.status === 409) { setErrMsg("That meeting already has a bot."); }
        else if (r.status === 401) { setErrMsg("Not signed in — sign in and retry."); }
        else {
          // 403 service_not_allowed / 503 service_authority_unavailable are the deciding service
          // refusing, not an access fault: they get their own words and their own fix.
          const state = resolveJoinError(await readApiFailure(r));
          if (state.kind === "denial") { setDenial(state.presentation); setErrMsg(null); refused = true; }
          else setErrMsg(state.headline);
        }
      }
    } catch { setSent("err"); setErrMsg("Couldn't reach the server."); }
    // The transient flash clears itself; a denial panel is sticky until the next attempt.
    if (!refused) setTimeout(() => setSent(null), 5000);
  };

  return (
    <div>
      <div style={{ display: "flex", gap: 6 }}>
        <input value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void addBot(); }}
          placeholder="Paste a meeting link (Meet / Zoom / Teams / Jitsi)…" aria-label="Meeting link"
          className="bg-2 bd-strong r-md pt-1_5 pr-2 pb-1_5 pl-2 c-1 t-xs" style={{ flex: 1, minWidth: 0, outline: "none" }} />
        <button onClick={() => void addBot()} disabled={!url.trim() || sent === "sending"} title="Send the Vexa bot to this meeting"
          className="bd-none r-md pt-0 pr-2 pb-0 pl-2 t-xs fw-600"
          style={{ flex: "none", background: url.trim() ? "var(--accent)" : "var(--panel2)", color: url.trim() ? "var(--on-accent)" : "var(--t3)", cursor: url.trim() ? "pointer" : "default" }}>
          {sent === "sending" ? "…" : "Add bot"}
        </button>
      </div>
      <div style={{ marginTop: 6 }}><SpawnLanguagePicker value={language} onChange={setLanguage} disabled={sent === "sending"} /></div>
      {sent === "ok" && <div style={{ fontSize: 11, color: "var(--green)", marginTop: 5, lineHeight: 1.4 }}>Bot sent — admit it in the meeting; it appears here once it starts transcribing.</div>}
      {denial
        ? <ServiceDenialPanel presentation={denial} onRetry={() => void addBot()} />
        : sent === "err" && <div className="t-xs c-danger mt-1 lh-snug">{errMsg ?? "Couldn't send."}</div>}
    </div>
  );
}
