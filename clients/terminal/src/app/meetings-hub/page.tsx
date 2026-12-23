"use client";
/** `/meetings-hub` — the Meetings hub page: the feed of past meetings and a per-meeting Copilot.
 *
 *  Signed-in only, like every other page: AuthGate logs the person in first. A client-only page for the
 *  same reason the workbench is — it reads the signed-in account's browser storage. */
import "../../platform/accountScopeInstall";
import "../gate.css";
import { useEffect, useState } from "react";
import { AuthGate } from "../AuthGate";
import { MeetingsHub } from "../../minutes/hub/MeetingsHub";

export default function MeetingsHubPage() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return <div className="bg-0 vx-gate-blank" />;
  return (
    <AuthGate>
      <MeetingsHub />
    </AuthGate>
  );
}
