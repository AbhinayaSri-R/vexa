"use client";
/** A link to the Meetings hub (`/meetings-hub`). Unstyled by default: the host passes the style (and
 *  content) that matches wherever it sits, so it looks like its neighbours. */
import type { CSSProperties, ReactNode } from "react";

export function MeetingsHubLink({ style, children }: { style?: CSSProperties; children?: ReactNode }) {
  return (
    <a href="/meetings-hub" style={{ textDecoration: "none", ...style }} title="Open the Meetings hub" aria-label="Open the Meetings hub">
      {children ?? "Meetings hub ↗"}
    </a>
  );
}
