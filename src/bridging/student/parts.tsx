// Small pieces the student screens share.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { BookOpen, Calculator, FlaskConical, MonitorSmartphone } from "lucide-react";
import { Button, Card, ErrorText } from "../ui";
import type { Answer } from "./studentApi";

export const SUBJECT_LOOK: Record<string, { color: string; icon: typeof BookOpen }> = {
  math: { color: "from-green-500 to-green-600", icon: Calculator },
  science: { color: "from-orange-500 to-red-500", icon: FlaskConical },
  english: { color: "from-blue-500 to-blue-600", icon: BookOpen },
  ict: { color: "from-purple-500 to-purple-600", icon: MonitorSmartphone },
};
export const TIER_LABEL: Record<string, string> = { easy: "Easy", intermediate: "Intermediate", difficult: "Difficult" };

/** Loads when the screen opens, and again when the student comes back to the app (another day, another phone). */
export function useFetch<T>(load: () => Promise<Answer<T>>, key: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const reload = useCallback(async () => {
    const out = await load();
    if (out.ok === false) setError(out.error); else { setError(""); setData(out.data); }
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    void reload();
    const back = () => { if (document.visibilityState === "visible") void reload(); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [reload]);
  return { data, error, reload };
}

export function Waiting({ error, retry }: { error: string; retry: () => void }) {
  return (
    <Card className="space-y-3 text-center">
      {error ? <><ErrorText>{error}</ErrorText><Button onClick={retry}>Try again</Button></> : <p className="text-[14.5px] text-slate-600">Loading…</p>}
    </Card>
  );
}

export const Heading = ({ children, note }: { children: ReactNode; note?: string }) => (
  <div>
    <h1 className="text-2xl font-bold text-[#f4c430]">{children}</h1>
    {note && <p className="text-[13.5px] text-white/75">{note}</p>}
  </div>
);
