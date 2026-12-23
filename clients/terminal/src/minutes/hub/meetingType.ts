/** Meeting kinds for the Meetings hub: guessed from the title, overridable per meeting.
 *
 *  A kind changes two things only: the quick-action chips the Copilot offers, and the system prompt the
 *  server builds for it (`/api/meeting-copilot/[id]` owns the prompt text, keyed by the same ids). */
export type MeetingKind = "general" | "engineering" | "design" | "planning" | "sales";

export const KINDS: { id: MeetingKind; label: string }[] = [
  { id: "general", label: "General" },
  { id: "engineering", label: "Engineering sync" },
  { id: "design", label: "Design critique" },
  { id: "planning", label: "Planning" },
  { id: "sales", label: "Customer / sales" },
];

const RULES: { kind: MeetingKind; re: RegExp }[] = [
  { kind: "design", re: /\b(design|critique|ux|ui|mockup|figma|wireframe|usability)\b/i },
  { kind: "engineering", re: /\b(eng(ineering)?|tech(nical)?|dev(ops)?|standup|stand-up|sync|sprint|retro(spective)?|architecture|incident|postmortem|code review|bug|deploy|api)\b/i },
  { kind: "planning", re: /\b(plan(ning)?|roadmap|kick-?off|okr|quarter|q[1-4]|strategy|backlog|prioriti[sz]ation)\b/i },
  { kind: "sales", re: /\b(sales|demo|customer|client|prospect|discovery|pitch|renewal|onboarding call)\b/i },
];

export function guessKind(title: string): MeetingKind {
  for (const r of RULES) if (r.re.test(title || "")) return r.kind;
  return "general";
}

const KEY = "vexa.hub.kind.";
export function readKind(meetingId: string): MeetingKind | null {
  try {
    const v = window.localStorage.getItem(KEY + meetingId);
    return KINDS.some((k) => k.id === v) ? (v as MeetingKind) : null;
  } catch { return null; }
}
export function writeKind(meetingId: string, kind: MeetingKind | null): void {
  try {
    if (kind) window.localStorage.setItem(KEY + meetingId, kind);
    else window.localStorage.removeItem(KEY + meetingId);
  } catch { /* storage unavailable: the choice just won't persist */ }
}

export interface Chip { label: string; prompt: string }

const SUMMARY: Chip = { label: "Summarize Meeting", prompt: "Summarize this meeting: the key points, in a few short bullets." };
const FOLLOWUP: Chip = { label: "Draft Follow-up Email", prompt: "Draft a short follow-up email to the participants covering what was agreed and the next steps. Use only what the transcript says." };

export const CHIPS: Record<MeetingKind, Chip[]> = {
  general: [
    SUMMARY,
    { label: "List Action Items", prompt: "List every action item with its owner, if one was named." },
    { label: "Extract Decisions", prompt: "List the decisions that were made, and who agreed." },
    FOLLOWUP,
  ],
  engineering: [
    SUMMARY,
    { label: "Technical Decisions", prompt: "List the technical decisions made, with the reasoning given." },
    { label: "Action Items & Owners", prompt: "List every action item with its owner, if one was named." },
    { label: "Risks & Blockers", prompt: "List the risks, blockers and unresolved technical issues that were raised." },
  ],
  design: [
    { label: "Summarize Feedback", prompt: "Summarize the design feedback, grouped by screen, component or flow." },
    { label: "Design Decisions", prompt: "List what was approved and what was decided." },
    { label: "Changes to Make", prompt: "List the changes that must be made, with who asked for each." },
    FOLLOWUP,
  ],
  planning: [
    { label: "Summarize Plan", prompt: "Summarize the plan that was discussed: goals and scope." },
    { label: "Milestones & Dates", prompt: "List milestones, deadlines and dates that were mentioned." },
    { label: "List Action Items", prompt: "List every action item with its owner. Flag any with no owner or no date." },
    FOLLOWUP,
  ],
  sales: [
    { label: "Summarize Call", prompt: "Summarize this conversation: who it was with and what it was about." },
    { label: "Needs & Objections", prompt: "List the customer's needs and objections that were raised." },
    { label: "Next Steps", prompt: "List the next steps and commitments made by each side." },
    FOLLOWUP,
  ],
};
