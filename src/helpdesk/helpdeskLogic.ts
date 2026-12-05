// The plain rules of the Scholar Helpdesk screen (no database, no screen), so they can be tested alone.

export const HELPDESK_TAG = "scholar_helpdesk";
const CONSULT_TAG = "scholar_counseling";

/** Helpdesk staff see every forwarded chat. */
export const isHelpdeskStaff = (u: { tags: string[] }): boolean => u.tags.includes(HELPDESK_TAG);
/** Consultation staff may open urgent chats only (the database enforces it). Either one sees the tool. */
export const canUseHelpdesk = (u: { tags: string[] }): boolean => u.tags.includes(HELPDESK_TAG) || u.tags.includes(CONSULT_TAG);

export type ChatState = "waiting_staff" | "assigned" | "waiting_scholar" | "resolved";
export type ListTab = "new" | "mine" | "waiting" | "resolved" | "all";

export const TAB_LABEL: Record<ListTab, string> = { new: "New", mine: "Assigned to me", waiting: "Waiting for scholar", resolved: "Resolved", all: "All" };
export const TAB_ORDER: ListTab[] = ["new", "mine", "waiting", "resolved", "all"];
export const STATE_LABEL: Record<ChatState, string> = { waiting_staff: "New", assigned: "Assigned", waiting_scholar: "Waiting for scholar", resolved: "Resolved" };
export const STATE_TONE: Record<ChatState, "amber" | "blue" | "grey" | "green"> = { waiting_staff: "amber", assigned: "blue", waiting_scholar: "grey", resolved: "green" };

/** "5 min ago", "3 h ago", "2 days ago": how long ago something happened. `now` is passed in so a test can fix the time. */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const ms = now - Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const min = Math.max(0, Math.floor(ms / 60000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? "1 day ago" : `${d} days ago`;
}

/** Who is expected to act next, in words for the list ("Scholar is waiting for an answer" / "Waiting for the scholar"). */
export function turnLine(state: ChatState, awaitingReply: boolean): string {
  if (state === "resolved") return "Resolved";
  if (state === "waiting_scholar") return "Waiting for the scholar";
  return awaitingReply ? "The scholar is waiting for an answer" : "Open";
}

/** A message of the chat as a line of the staff's thread: who wrote it and what it is. */
export type ThreadKind = "scholar" | "staff" | "assistant" | "system";
export function senderLabel(sender: ThreadKind, staffName?: string): string {
  if (sender === "scholar") return "Scholar";
  if (sender === "staff") return staffName ? `${staffName} (staff)` : "Staff";
  if (sender === "assistant") return "Assistant";
  return "System";
}

/** What an assistant or system line says in words, for the staff's thread (the scholar sees the same in their own language). */
export function describeAutomatic(m: { sender: string; kind: string; body: string; payload: Record<string, unknown> }): string {
  const p = m.payload ?? {};
  if (m.kind === "urgent") return `Urgent words were found${p.phrase ? ` ("${String(p.phrase)}")` : ""}. The hotline message was shown.`;
  if (m.kind === "menu") return "Showed the topics menu.";
  if (m.kind === "faq") return `Showed the FAQ: ${String(p.question ?? m.body.slice(0, 80))}`;
  if (m.kind === "status") return `Scholar looked at "My ${String(p.status ?? "status")}".`;
  if (m.kind === "handover") return m.sender === "assistant" ? "Offered to talk to a staff member." : "Scholar asked for staff and described the concern.";
  if (p.key === "forwarded") return p.urgent ? "The chat was forwarded to staff as URGENT." : "The chat was forwarded to staff.";
  if (p.key === "resolved") return "The chat was marked as resolved.";
  return m.body;
}

/** The names of the people a chat can be handed to are checked on the server; this only stops an empty choice. */
export function transferProblem(to: string, note: string): string {
  if (!to) return "Choose who should take this chat.";
  if (note.length > 500) return "The note is too long (500 letters at most).";
  return "";
}

/** A quick reply with the scholar's first name filled in where {name} is written. */
export function fillQuickReply(body: string, scholarName: string): string {
  const first = scholarName.trim().split(/\s+/)[0] ?? "";
  return body.split("{name}").join(first);
}
