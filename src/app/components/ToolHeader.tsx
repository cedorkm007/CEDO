// ─────────────────────────────────────────────────────────────
// src/app/components/ToolHeader.tsx
// The top of a staff tool page, the same in every tool (first used by the Scholar Helpdesk):
//   title row (icon, title, a small "i" with the explanation, the main button at the right) -> view switch -> warning bar -> tabs ("All" first).
// All of it stays frozen while the page scrolls (wider screens). Search and filters go below it, in the page.
// A section inside the page that owns its own choices puts them into the frozen part with <ToolHeaderTabs> and <ToolHeaderAction>.
// ─────────────────────────────────────────────────────────────
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Info } from "lucide-react";

const Slots = createContext<{ action: HTMLElement | null; tabs: HTMLElement | null } | null>(null);

export interface ToolView<T extends string> { key: T; label: string; icon: ReactNode }

interface ToolPageProps<T extends string> {
  title: string;
  icon: ReactNode;
  /** Behind the "i" beside the title. */
  about: ReactNode;
  aboutLabel?: string;
  /** Used for the ids of this page's parts, e.g. "helpdesk". */
  id: string;
  action?: ReactNode;
  views?: ToolView<T>[];
  view?: T;
  onView?: (view: T) => void;
  viewsLabel?: string;
  /** Frozen too, under the view switch: a warning bar, the page's tabs. */
  top?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function ToolPage<T extends string>({ title, icon, about, aboutLabel = `About ${title}`, id, action, views, view, onView, viewsLabel = `${title} view`, top, className = "", children }: ToolPageProps<T>) {
  const [infoOpen, setInfoOpen] = useState(false);
  const infoBox = useRef<HTMLDivElement>(null);
  const [stickTop, setStickTop] = useState(64);
  const [gap, setGap] = useState(0);
  const page = useRef<HTMLDivElement>(null);
  const [actionSlot, setActionSlot] = useState<HTMLElement | null>(null);
  const [tabsSlot, setTabsSlot] = useState<HTMLElement | null>(null);

  // The frozen block sits right under the portal's fixed top bar, whose height changes with the screen size, so it is measured (one pixel of overlap hides any seam).
  // The page itself starts a little lower than that bar. The block is pulled up over this gap (and padded by as much, so it looks the same): it is then already in its
  // frozen place before any scrolling, and does not move at all.
  useLayoutEffect(() => {
    const measure = () => {
      const h = document.querySelector("header")?.getBoundingClientRect().bottom;
      if (!h || h <= 0) return;
      const top = Math.max(0, Math.floor(h) - 1);
      setStickTop(top);
      const box = page.current?.getBoundingClientRect();
      if (box && box.width > 0) setGap(Math.max(0, box.top + window.scrollY - top));     // width 0 = another tool is on screen
    };
    measure(); window.addEventListener("resize", measure);
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    if (page.current) watch?.observe(page.current);
    return () => { window.removeEventListener("resize", measure); watch?.disconnect(); };
  }, []);

  // The little "i" next to the title: a click opens the explanation; a click anywhere else, or Escape, closes it.
  useEffect(() => {
    if (!infoOpen) return;
    const away = (e: MouseEvent) => { if (!infoBox.current?.contains(e.target as Node)) setInfoOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setInfoOpen(false); };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [infoOpen]);

  return (
    <div ref={page} className={`flow-root ${className}`}>
      <div className="z-30 -mx-4 flow-root bg-background px-4 md:sticky" style={{ top: stickTop, marginTop: -gap, paddingTop: 12 + gap }} data-testid={`${id}-frozen-top`}>
        {/* On a narrow screen the main button drops under the title instead of squeezing it. */}
        <div className="mb-3 flex min-h-10 flex-wrap items-center gap-2">
          <div className="relative flex min-w-0 items-center gap-2" ref={infoBox}>
            <h1 className="flex items-center gap-2 text-xl font-bold text-foreground">{icon} {title}</h1>
            <button type="button" aria-label={aboutLabel} aria-expanded={infoOpen} aria-controls={`${id}-info`} title={aboutLabel} onClick={() => setInfoOpen(o => !o)}
              className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Info size={16} /></button>
            {infoOpen && (
              <div id={`${id}-info`} role="note" className="absolute left-0 top-full z-40 mt-1 max-h-[60vh] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg border border-border bg-white p-3 text-[13px] leading-relaxed text-foreground shadow-lg">
                {about}
              </div>
            )}
          </div>
          {action}
          <div ref={setActionSlot} className="contents" />
        </div>

        {views && views.length > 0 && (
          <div className="mb-4 inline-flex max-w-full flex-wrap rounded-lg border border-border bg-white p-0.5" role="group" aria-label={viewsLabel}>
            {views.map(v => (
              <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => onView?.(v.key)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-semibold ${view === v.key ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted"}`}>{v.icon} {v.label}</button>
            ))}
          </div>
        )}

        {top}
        <div ref={setTabsSlot} />
      </div>
      <Slots.Provider value={{ action: actionSlot, tabs: tabsSlot }}>{children}</Slots.Provider>
    </div>
  );
}

export interface ToolTab<T extends string> { key: T; label: ReactNode; /** A red number: items that need attention. Hidden when 0. */ badge?: number }

/** The underlined tabs. Put "All" first. */
export function ToolTabs<T extends string>({ tabs, value, onChange, label }: { tabs: ToolTab<T>[]; value: T; onChange: (tab: T) => void; label: string }) {
  return (
    <div className="flex w-full gap-1 overflow-x-auto border-b border-border" role="tablist" aria-label={label}>
      {tabs.map(t => (
        <button key={t.key} type="button" role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)}
          className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-[13.5px] font-bold transition-colors ${value === t.key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
          {t.label}
          {(t.badge ?? 0) > 0 && <span className="rounded-full bg-red-600 px-1.5 text-[11px] font-bold text-white">{t.badge}</span>}
        </button>
      ))}
    </div>
  );
}

/** Puts its content in the frozen part of the surrounding ToolPage (where it is written, when there is none). */
export function ToolHeaderTabs({ children }: { children: ReactNode }) {
  const slots = useContext(Slots);
  if (!slots) return <>{children}</>;
  return slots.tabs ? createPortal(children, slots.tabs) : null;
}

/** Puts a button at the right of the title of the surrounding ToolPage. */
export function ToolHeaderAction({ children }: { children: ReactNode }) {
  const slots = useContext(Slots);
  if (!slots) return <>{children}</>;
  return slots.action ? createPortal(<div className="ml-auto shrink-0">{children}</div>, slots.action) : null;
}
