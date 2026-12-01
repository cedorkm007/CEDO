// What the student screens ask of the Bridging database. The database only ever returns the signed-in student's own answers and scores.
import { db } from "../api";
import type { MonthDay } from "./studentLogic";

export type Answer<T> = { ok: true; data: T } | { ok: false; error: string };

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<Answer<T>> {
  const { data, error } = await db.rpc(fn, args);
  if (!error) return { ok: true, data: data as T };
  const message = /failed to fetch|network/i.test(error.message) ? "Couldn't reach the server. Check your connection and try again."
    : /could not find the function/i.test(error.message) ? "Quests and tests are not set up yet. Please come back later." : error.message;
  return { ok: false, error: message };
}

export interface TodayQuest { setId: string; subject: string; tier: string; title: string; questions: number; tries: number; best: { correct: number; total: number } | null; resume: string | null }
export interface HomeData {
  today: string;
  quests: TodayQuest[];
  tests: { setId: string; title: string; closesAt: string | null }[];
  month: MonthDay[];
  subjects: { subject: string; quests: number; average: number }[];
  recent: { attemptId: string; subject: string; tier: string; title: string; date: string; correct: number; total: number }[];
}
export const home = () => rpc<HomeData>("bridging_home");

export interface TestListing {
  setId: string | null; title: string; testType: string; opensAt: string | null; closesAt: string | null; state: "open" | "upcoming" | "closed"; questions: number;
  attempt: { id: string; finished: boolean; correct: number | null; total: number } | null;
}
export const tests = () => rpc<TestListing[]>("bridging_tests");
export const start = (setId: string) => rpc<string>("bridging_start", { p_set: setId });

export interface Item {
  position: number; body: string; imagePath: string | null; choices: { key: string; text: string }[]; chosen: string | null;
  /** Only where the student may see them. */
  answer?: string; explanation?: string; isCorrect?: boolean;
}
export interface Attempt {
  id: string; setId: string | null; kind: "quest" | "test"; title: string; subject: string | null; tier: string | null; date: string | null; total: number;
  finished: boolean; correct: number | null; open: boolean; closesAt: string | null; items: Item[];
  /** false for a submitted test that has not closed yet: the score is known, the answers are not shown. */
  revealed: boolean; answersAt: string | null;
}
export const attempt = (id: string) => rpc<Attempt>("bridging_attempt", { p_attempt: id });
export interface Marked { chosen: string; answer?: string; explanation?: string; isCorrect?: boolean; finished?: boolean; correct?: number }
export const answer = (id: string, position: number, choice: string) => rpc<Marked>("bridging_answer", { p_attempt: id, p_position: position, p_choice: choice });
export const submit = (id: string) => rpc<null>("bridging_submit", { p_attempt: id });

export const pictureUrl = (path: string) => db.storage.from("bridging-question-images").getPublicUrl(path).data.publicUrl;
