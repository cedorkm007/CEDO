// ─────────────────────────────────────────────────────────────
// src/sead/components/AnnouncementDot.tsx
// A small "i" circle that holds a page's announcements. It shines every 30 seconds so staff notice there is something to read.
// A click opens the announcements; a click anywhere else, or Escape, closes them.
// ─────────────────────────────────────────────────────────────
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Info } from "lucide-react";

const WIDTH = 416;   // the pop-up's width on a wide screen (26rem)

// Two soft glows in the first two seconds of every 30 seconds. Only the glow and the colour change; nothing moves.
const STYLES = `
@keyframes announce-shine {
  0%, 7%, 100% { background-color: #fef3c7; box-shadow: 0 0 0 0 rgba(245, 158, 11, 0); }
  1%, 4% { background-color: #fcd34d; box-shadow: 0 0 0 3px rgba(245, 158, 11, .75), 0 0 14px 6px rgba(251, 191, 36, .85); }
  2.8% { background-color: #fef3c7; box-shadow: 0 0 0 6px rgba(245, 158, 11, 0); }
}
.announce-dot { background-color: #fef3c7; }
.announce-dot[data-shine="true"] { animation: announce-shine 30s ease-in-out infinite; }
`;

export function AnnouncementDot({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [shift, setShift] = useState(0);        // moves the pop-up left when it would leave the screen
  const box = useRef<HTMLSpanElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  function toggle() {
    if (!open && box.current) {
      const left = box.current.getBoundingClientRect().left;
      const width = Math.min(WIDTH, window.innerWidth - 32);
      setShift(Math.min(0, window.innerWidth - 16 - width - left));
    }
    setOpen(o => !o);
  }

  return (
    <span ref={box} className="relative mx-1 inline-flex items-center self-center">
      <style>{STYLES}</style>
      <button type="button" aria-label={label} title={label} aria-expanded={open} aria-controls={id} onClick={toggle} data-shine={!open}
        className="announce-dot inline-flex h-6 w-6 items-center justify-center rounded-full border border-amber-400 text-amber-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        <Info size={15} aria-hidden="true" />
      </button>
      {open && (
        <div id={id} role="region" aria-label={label} style={{ left: shift }}
          className="absolute top-full z-40 mt-2 max-h-[60vh] w-[26rem] max-w-[calc(100vw-2rem)] space-y-2 overflow-y-auto rounded-xl border border-border bg-white p-2 text-left font-normal leading-relaxed shadow-lg">
          {children}
        </div>
      )}
    </span>
  );
}
