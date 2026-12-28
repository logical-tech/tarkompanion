import { type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Glyph } from "./icons.tsx";
import { t } from "./lang.ts";

export type WindowKind = "open" | "inspect" | "pick";
export type OpenWindow = {
  key: string;
  kind: WindowKind;
  /** The item shown, or the one with the slot to fill */
  id: string;
  slot?: string;
  panel?: "sell" | "split";
  x: number;
  y: number;
  /** The highest is in front. The list keeps its order, so nothing is taken from under a finger. */
  z: number;
};

const HEADER = 72;
const EDGE = 8;
/** Kept while another section is open */
let kept: OpenWindow[] = [];
let front = 1;

/** Next to the window in front, so one does not hide the other. Null without one, or without room. */
function beside() {
  const last = [...document.querySelectorAll<HTMLElement>("[data-window]")].sort((a, b) => Number(b.style.zIndex) - Number(a.style.zIndex))[0]?.getBoundingClientRect();
  return last && innerWidth - last.right > 340 ? { x: last.right + EDGE, y: last.top } : null;
}

/** On a phone nothing is kept, or a sheet would come up by itself */
export function useWindows(isWide: boolean) {
  const [windows, setWindows] = useState(isWide ? kept : []);
  useEffect(() => void (kept = windows), [windows]);

  const open = (kind: WindowKind, id: string, more: { slot?: string; panel?: "sell" | "split" } = {}) =>
    setWindows((all) => {
      const key = [kind, id, more.slot].join("/");
      const step = all.length % 7;
      const old = all.find((entry) => entry.key === key);
      if (old) return all.map((entry) => (entry === old ? { ...entry, ...more, z: ++front } : entry));
      return [...all, { key, kind, id, ...more, ...(beside() ?? { x: Math.max(EDGE, innerWidth * 0.3 + step * 36), y: HEADER + 12 + step * 36 }), z: ++front }];
    });
  const close = (key: string) => setWindows((all) => all.filter((entry) => entry.key !== key));
  /** Something else in the same place */
  const replace = (key: string, kind: WindowKind, id: string) =>
    setWindows((all) => {
      const next = [kind, id, undefined].join("/");
      return all.filter((entry) => entry.key !== next).map((entry) => (entry.key === key ? { ...entry, key: next, kind, id, slot: undefined, panel: undefined } : entry));
    });
  const raise = (key: string) =>
    setWindows((all) => (all.every((entry) => entry.key === key || entry.z < all.find((other) => other.key === key)!.z) ? all : all.map((entry) => (entry.key === key ? { ...entry, z: ++front } : entry))));
  const move = (key: string, x: number, y: number) => setWindows((all) => all.map((entry) => (entry.key === key ? { ...entry, x, y } : entry)));
  const closeAll = () => setWindows([]);
  return { windows, open, close, closeAll, replace, raise, move };
}
export type WindowsOf = ReturnType<typeof useWindows>;

/** A window like those of the game: moved by its title, brought to the front by a touch */
export function FloatingWindow(props: { entry: OpenWindow; title: string; className?: string; tools?: ReactNode; control: WindowsOf; children: ReactNode }) {
  const { entry, title, className = "", tools, control, children } = props;
  const box = useRef<HTMLElement>(null);
  const held = useRef<{ dx: number; dy: number } | null>(null);
  const at = useRef({ x: entry.x, y: entry.y });

  const place = (x: number, y: number) => {
    const element = box.current!;
    at.current = {
      x: Math.max(EDGE, Math.min(x, innerWidth - element.offsetWidth - EDGE)),
      y: Math.max(HEADER, Math.min(y, innerHeight - element.offsetHeight - EDGE)),
    };
    element.style.left = `${at.current.x}px`;
    element.style.top = `${at.current.y}px`;
  };

  useLayoutEffect(() => {
    // Whatever changes size, the window stays whole on the page
    const settle = () => box.current && place(at.current.x, at.current.y);
    settle();
    const observer = new ResizeObserver(settle);
    observer.observe(box.current!);
    addEventListener("resize", settle);
    return () => {
      observer.disconnect();
      removeEventListener("resize", settle);
    };
  }, []);

  useEffect(() => {
    const last = document.activeElement as HTMLElement | null;
    const element = box.current!;
    element.focus({ preventScroll: true });
    return () => {
      if (element.contains(document.activeElement) || document.activeElement === document.body) last?.focus?.({ preventScroll: true });
    };
  }, []);

  const grab = (event: PointerEvent) => {
    if (event.button !== 0 || (event.target as Element).closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    held.current = { dx: event.clientX - at.current.x, dy: event.clientY - at.current.y };
  };
  const release = () => {
    if (!held.current) return;
    held.current = null;
    control.move(entry.key, at.current.x, at.current.y);
  };

  return createPortal(
    <section
      ref={box}
      role="dialog"
      aria-label={title}
      tabIndex={-1}
      data-window
      onPointerDownCapture={() => control.raise(entry.key)}
      className={`window fixed flex max-h-[calc(100dvh-5.5rem)] max-w-[calc(100vw-1rem)] flex-col border border-line bg-panel text-ink shadow-xl shadow-black/70 outline-none ${className}`}
      style={{ zIndex: entry.z }}
    >
      <header
        className="flex shrink-0 cursor-grab touch-none items-center gap-1 border-b border-line bg-raised select-none active:cursor-grabbing"
        onPointerDown={grab}
        onPointerMove={(event) => held.current && place(event.clientX - held.current.dx, event.clientY - held.current.dy)}
        onPointerUp={release}
        onPointerCancel={release}
      >
        <h2 className="min-w-0 flex-1 truncate py-1.5 pl-3 font-semibold">{title}</h2>
        {tools}
        <button type="button" className="pressable grid h-9 w-10 shrink-0 place-items-center text-muted hover:bg-bad hover:text-onbrass" aria-label={t(`Chiudi ${title}`, `Close ${title}`)} onClick={() => control.close(entry.key)}>
          <Glyph name="close" className="size-4.5" />
        </button>
      </header>
      <div data-scroll className="min-h-0 flex-1 overflow-auto overscroll-contain [scrollbar-width:thin]">{children}</div>
    </section>,
    layer(),
  );
}

/** All windows share one layer, so among themselves they can have any height without covering the header */
function layer() {
  const old = document.getElementById("windows");
  if (old) return old;
  const made = document.createElement("div");
  made.id = "windows";
  // Below the header of the page, which has 20
  made.className = "relative z-10";
  document.body.append(made);
  return made;
}

/** Apart from what comes before it: another kind of thing to do */
export type MenuEntry = { label: string; isOff?: boolean; isApart?: boolean; run: () => void };

/** What can be done with an item, where it was pressed with the right button */
export function ItemMenu({ title, x, y, entries, onClose }: { title: string; x: number; y: number; entries: MenuEntry[]; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = box.current!;
    if (!element.matches(":popover-open")) element.showPopover();
    element.style.left = `${Math.max(EDGE, Math.min(x, innerWidth - element.offsetWidth - EDGE))}px`;
    element.style.top = `${Math.max(EDGE, Math.min(y, innerHeight - element.offsetHeight - EDGE))}px`;
  }, [x, y, entries.length]);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>("button:enabled")?.focus({ preventScroll: true });
    addEventListener("resize", onClose);
    return () => removeEventListener("resize", onClose);
  }, []);
  return (
    <div
      ref={box}
      popover="auto"
      role="menu"
      aria-label={title}
      data-menu
      onToggle={(event) => event.newState === "closed" && onClose()}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
        if (!by) return;
        event.preventDefault();
        const all = [...box.current!.querySelectorAll<HTMLElement>("button:enabled")];
        all.at((all.indexOf(document.activeElement as HTMLElement) + by) % all.length)?.focus();
      }}
      className="item-menu fixed inset-auto m-0 min-w-52 border border-line bg-panel py-1 text-ink shadow-xl shadow-black/70"
    >
      <p className="truncate border-b border-line px-3 pt-1 pb-1.5 text-sm text-muted">{title}</p>
      {entries.map(({ label, isOff, isApart, run }) => (
        <button key={label} type="button" role="menuitem" disabled={isOff} onClick={() => { onClose(); run(); }} className={`block min-h-9 w-full px-3 text-left outline-none enabled:hover:bg-raised enabled:focus-visible:bg-raised disabled:opacity-40 pointer-coarse:min-h-11 ${isApart ? "border-t border-line" : ""}`}>
          {label}
        </button>
      ))}
    </div>
  );
}
