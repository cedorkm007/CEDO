// Rules for the student screens: the month calendar, scores and what a test or quest button says. No browser or database code, so tests can run it alone.

export const percent = (correct: number, total: number): number => (total > 0 ? Math.round((correct / total) * 100) : 0);

export interface MonthDay { date: string; sets: number; done: number }
export interface Cell { day: number; date: string; state: "none" | "all" | "some" | "missed" | "todo"; today: boolean }

/** The month of `today` ("2027-01-15") as weeks starting on Sunday; empty places are null. */
export function monthGrid(today: string, days: MonthDay[]): (Cell | null)[][] {
  const [year, month] = today.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const count = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: (Cell | null)[] = Array.from({ length: first }, () => null);
  for (let day = 1; day <= count; day++) {
    const date = `${today.slice(0, 8)}${String(day).padStart(2, "0")}`;
    const d = days.find(x => x.date === date);
    const state = !d || d.sets === 0 ? "none" : d.done >= d.sets ? "all" : d.done > 0 ? "some" : date < today ? "missed" : "todo";
    cells.push({ day, date, state, today: date === today });
  }
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

export const monthName = (today: string): string => new Date(`${today.slice(0, 8)}01T00:00:00Z`).toLocaleDateString("en-PH", { month: "long", year: "numeric", timeZone: "UTC" });
export const dayName = (date: string): string => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-PH", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
/** A moment, shown in Philippine time wherever the phone thinks it is. */
export const manilaWhen = (iso: string): string => new Date(iso).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" });

/** Where to continue: the first question without an answer, otherwise the first question. */
export const firstUnanswered = (items: { chosen: string | null }[]): number => Math.max(0, items.findIndex(i => !i.chosen));
/** The next question without an answer after this one (going round once), or -1 when all are answered. */
export function nextUnanswered(items: { chosen: string | null }[], from: number): number {
  for (let step = 1; step <= items.length; step++) {
    const i = (from + step) % items.length;
    if (!items[i].chosen) return i;
  }
  return -1;
}

export const questButton = (q: { tries: number; resume: string | null }): string => (q.resume ? "Continue" : q.tries > 0 ? "Try again" : "Start");
