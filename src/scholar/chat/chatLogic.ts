// Plain rules of the scholar chat that need no screen, so they can be tested alone.
import type { ChatMessage } from "./chatApi";

/** The order of a chat is the running number the database gives each message; messages that are already shown are not added twice. */
export function mergeMessages(prev: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const seen = new Set(prev.map(m => m.id));
  const fresh = incoming.filter(m => !seen.has(m.id));
  if (!fresh.length) return prev;
  return [...prev, ...fresh].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
}
