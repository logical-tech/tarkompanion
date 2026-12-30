import { type ComponentProps, type CSSProperties, type PointerEvent, type ReactNode, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { CatalogItem, Condition } from "../shared/types.ts";
import { type Drawing, Glyph } from "./icons.tsx";
import { useSlider } from "./motion.ts";
import { locale, t } from "./lang.ts";

const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 0, useGrouping: "always" });
export const format = (value: number) => number.format(value);

const time = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const formatTime = (milliseconds: number) => time.format(milliseconds);
const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric" });
export const formatDay = (milliseconds: number) => day.format(milliseconds);

/** Short amount for a stash cell. Rounded down, so nobody seems to own more than they do. */
export function formatShort(value: number) {
  if (value < 10_000) return format(value);
  return value < 1_000_000 ? `${Math.floor(value / 1000)}k` : `${format(Math.floor(value / 1_000_000))}M`;
}

const symbols: Record<string, string> = {
  "5449016a4bdc2d6f028b456f": "₽",
  "5696686a4bdc2da3298b456a": "$",
  "569668774bdc2da2298b4568": "€",
};
export const currencyOf = (tpl: string) => symbols[tpl];

export const tintOf = (item?: CatalogItem) => `var(--tint-${item?.color || "none"}, var(--tint))`;

export function describeCondition(condition: Condition) {
  if (condition?.now == null) return null;
  return condition.max == null ? format(condition.now) : `${format(condition.now)}/${format(condition.max)}`;
}

/** Item picture: with the parts that are on it where the game has drawn it (look), else the usual one. New items may have none, so the short name takes its place. */
export function Icon(props: { item?: CatalogItem; look?: string | null; large?: boolean; className?: string; style?: CSSProperties }) {
  const { item, look, large, className = "", style } = props;
  const [failed, setFailed] = useState<string[]>([]);
  const source = item && [look && `/api/looks/${look}`, `/icons/${item.picture}${large ? "-large" : ""}.webp`].find((one) => one && !failed.includes(one));
  if (!source)
    return (
      <span className={`flex items-center justify-center overflow-hidden p-0.5 text-center text-[0.65rem] leading-tight break-all ${className}`}>
        {item?.shortName || "?"}
      </span>
    );
  return (
    <img
      src={source}
      alt=""
      loading="lazy"
      draggable={false}
      onError={() => setFailed((before) => [...before, source])}
      style={style}
      className={`object-contain [filter:var(--picture)] ${className}`}
    />
  );
}

/** The picture of an item big, on the colour it has in the game */
export function Portrait({ item, look, mounted, isDrawing = false, className = "h-36" }: { /** The game is making a better picture */ isDrawing?: boolean; item?: CatalogItem; look?: string | null; /** A part to show in the corner, where the picture does not have it */ mounted?: CatalogItem; className?: string }) {
  return (
    <div className={`relative grid shrink-0 place-items-center border border-line p-2 ${className}`} style={{ backgroundColor: tintOf(item) }}>
      <Icon item={item} look={look} large className={`size-full min-h-0 transition-opacity duration-200 ${isDrawing ? "opacity-40" : ""}`} />
      {mounted && <span className="absolute right-0.5 bottom-0.5 aspect-square h-2/5 min-h-6 border border-line bg-ground/85 p-px"><Icon key={mounted.id} item={mounted} className="enter-fade size-full" /></span>}
      {isDrawing && (
        <span role="status" className="enter-fade absolute bottom-1.5 left-2 flex items-center gap-1.5 text-sm text-ink">
          <span aria-hidden className="drawing-dot size-1.5 rounded-full bg-brass" />
          {t("Il gioco sta disegnando l'arma…", "The game is drawing the weapon…")}
        </span>
      )}
    </div>
  );
}

export function Notice({ children, tone = "muted", icon }: { children: ReactNode; tone?: "muted" | "bad"; icon?: Drawing }) {
  const drawing = icon ?? (tone === "bad" ? "alert" : null);
  return (
    <div role={tone === "bad" ? "alert" : "status"} className={`enter-fade mx-auto grid max-w-md justify-items-center gap-3 px-6 py-12 text-center text-pretty ${tone === "bad" ? "text-bad" : "text-muted"}`}>
      {drawing && <Glyph name={drawing} className="size-8" />}
      <div className="grid justify-items-center gap-4">{children}</div>
    </div>
  );
}

/** An error next to the button that caused it */
export const Problem = ({ children }: { children: ReactNode }) => (
  <p role="alert" className="enter-shake flex gap-2 text-bad">
    <Glyph name="alert" className="mt-0.5 size-5" />
    <span>{children}</span>
  </p>
);

/** Shapes of the rows about to come */
export function Bones({ rows = 6, height = "h-16", label }: { rows?: number; height?: string; label: string }) {
  return (
    <div role="status" className="grid gap-2">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, index) => <div key={index} className={`bone rounded-sm ${height}`} style={{ opacity: 1 - index / (rows + 1) }} />)}
    </div>
  );
}

/** Button for something that takes a moment. The label changes, its size does not. */
export function Action(props: ComponentProps<"button"> & { busy: boolean; busyLabel: string }) {
  const { busy, busyLabel, children, disabled, className = "btn", ...rest } = props;
  return (
    <button type="button" {...rest} disabled={disabled || busy} aria-busy={busy} className={className}>
      <span className="stack">
        <span className={busy ? "invisible" : ""}>{children}</span>
        <span className={busy ? "" : "invisible"} aria-hidden={!busy}>{busyLabel}</span>
      </span>
    </button>
  );
}

/** Asks once more on the same button. Leaving it takes the question back. */
export function Confirm({ label, sure, busy = false, className = "btn-quiet text-bad", onConfirm }: { label: string; sure: string; busy?: boolean; className?: string; onConfirm: () => void }) {
  const [isAsking, setIsAsking] = useState(false);
  return (
    <button type="button" disabled={busy} aria-busy={busy} className={`${className} ${isAsking ? "border-bad" : ""}`} onBlur={() => setIsAsking(false)} onClick={() => { if (isAsking) onConfirm(); setIsAsking(!isAsking); }}>
      <span className="stack" aria-live="polite">
        <span className={isAsking ? "invisible" : ""} aria-hidden={isAsking}>{label}</span>
        <span className={isAsking ? "" : "invisible"} aria-hidden={!isAsking}>{sure}</span>
      </span>
    </button>
  );
}

/** Whole number typed by hand or with the buttons at its sides. It may be empty while typing, which counts as zero. */
export function NumberField(props: {
  label: string;
  value: number;
  max: number;
  hint?: ReactNode;
  /** Buttons for one less and one more */
  steps?: boolean;
  shortcuts?: { label: string; value: number }[];
  onChange: (value: number) => void;
}) {
  const { label, value, max, hint, steps, shortcuts = [], onChange } = props;
  const id = useId();
  const step = (by: number) => onChange(Math.min(max, Math.max(1, value + by)));
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id}>{label}</label>
      <div className="flex gap-2">
        {steps && <button type="button" className="btn-quiet grid w-11 shrink-0 place-items-center px-0" aria-label={t("Uno in meno", "One less")} disabled={value <= 1} onClick={() => step(-1)}><Glyph name="minus" /></button>}
        <input
          id={id}
          inputMode="numeric"
          autoComplete="off"
          className={`field w-full min-w-0 tabular-nums ${steps ? "text-center" : ""}`}
          value={value > 0 ? format(value) : ""}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onChange={(event) => onChange(Math.min(max, Number(event.target.value.replace(/\D/g, ""))))}
          onKeyDown={(event) => {
            const by = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0;
            if (!steps || !by) return;
            event.preventDefault();
            step(event.shiftKey ? by * 10 : by);
          }}
        />
        {steps && <button type="button" className="btn-quiet grid w-11 shrink-0 place-items-center px-0" aria-label={t("Uno in più", "One more")} disabled={value >= max} onClick={() => step(1)}><Glyph name="plus" /></button>}
      </div>
      {shortcuts.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {shortcuts.map((shortcut) => (
            <button key={shortcut.label} type="button" aria-pressed={value === shortcut.value} className="btn-quiet px-2.5 text-sm aria-pressed:border-brass aria-pressed:text-brass" onClick={() => onChange(shortcut.value)}>
              {shortcut.label}
            </button>
          ))}
        </div>
      )}
      {hint && <p id={`${id}-hint`} className="text-sm text-muted">{hint}</p>}
    </div>
  );
}

export function SearchField({ label, value, onChange, className = "", hotkey = false }: { label: string; value: string; onChange: (value: string) => void; className?: string; hotkey?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!hotkey) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || (event.target as Element).closest?.("input, textarea, select, dialog")) return;
      event.preventDefault();
      input.current?.select();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [hotkey]);
  return (
    <div className={`relative ${className}`}>
      <Glyph name="search" className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted" />
      <input
        ref={input}
        type="search"
        aria-label={label}
        placeholder={label}
        className="field w-full pr-11 pl-10"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !value) return;
          // Esc empties the box first, and closes the panel around it only the next time
          event.preventDefault();
          event.stopPropagation();
          onChange("");
        }}
      />
      {value && (
        <button type="button" aria-label={t("Svuota la ricerca", "Clear the search")} className="btn-bare enter-fade absolute top-0 right-0" onClick={() => { onChange(""); input.current?.focus(); }}>
          <Glyph name="close" />
        </button>
      )}
    </div>
  );
}

/** A few options side by side */
export function Choice<T extends string>(props: {
  label: string;
  hideLabel?: boolean;
  /** The options share all the room there is */
  wide?: boolean;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const { label, hideLabel, wide = false, value, options, onChange } = props;
  const name = useId();
  const box = useSlider<HTMLDivElement>(value);
  return (
    <fieldset className="min-w-0">
      <legend className={hideLabel ? "sr-only" : "mb-1.5"}>{label}</legend>
      <div ref={box} className={`relative max-w-full overflow-x-auto rounded-sm border border-line [scrollbar-width:none] ${wide ? "flex *:flex-1" : "inline-flex"}`}>
        <span aria-hidden className="slider inset-y-0 border-b-2 border-brass bg-raised" />
        {options.map((option) => (
          <label
            key={option.value}
            data-chosen={value === option.value || undefined}
            className="relative grid min-h-11 cursor-pointer place-items-center px-2.5 whitespace-nowrap text-muted transition-colors duration-150 hover:text-ink has-checked:text-ink has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-brass sm:px-3"
          >
            <input type="radio" name={name} className="sr-only" checked={value === option.value} onChange={() => onChange(option.value)} />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** A number that changes under the eyes: only the digits that differ move, up when it grows */
export function Amount({ value, short = false }: { value: number; short?: boolean }) {
  const text = short ? formatShort(value) : format(value);
  const [shown, setShown] = useState({ value, text, before: text, turn: 0 });
  if (shown.text !== text) setShown({ value, text, before: shown.text, turn: shown.turn + 1 });
  const { before, turn } = shown;
  const way = useRef(1);
  const last = useRef(value);
  if (last.current !== value) {
    way.current = value > last.current ? 1 : -1;
    last.current = value;
  }
  if (turn === 0) return <span className="tabular-nums">{text}</span>;
  return (
    <span className="whitespace-nowrap tabular-nums" style={{ ["--way" as string]: way.current }}>
      <span className="sr-only">{text}</span>
      <span aria-hidden>
        {[...text].map((letter, index) => {
          // Compared from the right, where thousands line up
          const old = before[before.length - text.length + index] ?? "";
          return old === letter ? letter : (
            <span key={`${turn}/${index}`} className="digit"><span>{old}</span><span>{letter}</span></span>
          );
        })}
      </span>
    </span>
  );
}

type Message = { id: number; text: string; tone: "good" | "bad"; action?: { label: string; run: () => void } };
let message: Message | null = null;
let isToastOpen = false;
let toastTimer: ReturnType<typeof setTimeout>;
const toastListeners = new Set<() => void>();
const tellToast = () => {
  for (const listener of toastListeners) listener();
};
function closeToast() {
  clearTimeout(toastTimer);
  isToastOpen = false;
  tellToast();
}

/** Tell how something went, for a few seconds */
export function toast(text: string, options: { tone?: "good" | "bad"; action?: Message["action"] } = {}) {
  clearTimeout(toastTimer);
  message = { id: (message?.id ?? 0) + 1, text, tone: options.tone ?? "good", action: options.action };
  isToastOpen = true;
  toastTimer = setTimeout(closeToast, options.tone === "bad" ? 8000 : 5000);
  tellToast();
}

const listenToast = (listener: () => void) => {
  toastListeners.add(listener);
  return () => toastListeners.delete(listener);
};

export function Toast() {
  const box = useRef<HTMLDivElement>(null);
  const shown = useSyncExternalStore(listenToast, () => message);
  const isOpen = useSyncExternalStore(listenToast, () => isToastOpen);

  // An open sheet is above everything else on the page, so the message has to be put above it each time
  useEffect(() => {
    if (!isOpen || !box.current) return;
    if (box.current.matches(":popover-open")) box.current.hidePopover();
    box.current.showPopover();
  }, [isOpen, shown?.id]);

  return (
    <div ref={box} popover="manual" className="pointer-events-none fixed inset-x-0 top-auto bottom-20 m-0 w-full max-w-none justify-center overflow-visible bg-transparent px-4 py-2 text-ink open:flex lg:bottom-6">
      <div role={shown?.tone === "bad" ? "alert" : "status"} data-open={isOpen || undefined} className="toast pointer-events-auto flex max-w-lg items-center gap-3 rounded-sm border border-line bg-raised py-1.5 pr-1.5 pl-3 shadow-lg shadow-black/50">
        {shown && (
          <>
            <Glyph key={shown.id} name={shown.tone === "bad" ? "alert" : "check"} drawn={shown.tone === "good"} className={`size-5 ${shown.tone === "bad" ? "text-bad" : "text-good"}`} />
            <p className="min-w-0 flex-1 py-1.5">{shown.text}</p>
            {shown.action ? (
              <button type="button" className="btn-quiet shrink-0 text-brass" onClick={() => { shown.action!.run(); closeToast(); }}>{shown.action.label}</button>
            ) : (
              <button type="button" className="btn-bare" aria-label={t("Chiudi il messaggio", "Close the message")} onClick={closeToast}><Glyph name="close" /></button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** Close a dialog after it has moved away */
export function leave(element: HTMLDialogElement) {
  if (element.dataset.leaving !== undefined) return;
  element.dataset.leaving = "";
  // Reading a style starts the way out. When nothing moves there is nothing to wait for.
  void element.offsetWidth;
  const moving = element.getAnimations().map((animation) => animation.finished);
  void Promise.race([Promise.allSettled(moving), new Promise((done) => setTimeout(done, 400))]).then(() => element.close());
}

/** Side panel on a wide screen, or a window in the middle, and bottom sheet on a phone. What is inside closes it with the function it is given, so it always leaves properly. */
export function Sheet({ title, onClose, isWindow = false, children }: { title: string; onClose: () => void; isWindow?: boolean; children: (close: () => void) => ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const held = useRef<{ from: number; at: number; time: number } | null>(null);

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  const close = () => dialog.current && leave(dialog.current);

  /** Only on a phone, where the sheet comes from below */
  const grab = (event: PointerEvent) => {
    if (innerWidth >= 768 || (event.target as Element).closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    held.current = { from: event.clientY, at: 0, time: performance.now() };
    dialog.current!.dataset.held = "";
  };
  const drag = (event: PointerEvent) => {
    if (!held.current) return;
    const by = event.clientY - held.current.from;
    // Pulled the wrong way it resists
    held.current.at = by < 0 ? by * 0.15 : by;
    dialog.current!.style.setProperty("--drag", `0 ${held.current.at}px`);
  };
  const release = () => {
    if (!held.current) return;
    const { at, time } = held.current;
    held.current = null;
    const element = dialog.current!;
    delete element.dataset.held;
    if (at > element.offsetHeight * 0.3 || at / Math.max(1, performance.now() - time) > 0.6) close();
    else element.style.removeProperty("--drag");
  };

  return (
    <dialog
      ref={dialog}
      onCancel={(event) => {
        if (event.target !== dialog.current) return;
        event.preventDefault();
        close();
      }}
      onClose={(event) => event.target === dialog.current && onClose()}
      onClick={(event) => event.target === dialog.current && close()}
      aria-label={title}
      className={`sheet fixed inset-x-0 top-auto bottom-0 m-0 w-full max-w-none flex-col overflow-hidden border-t border-line bg-panel text-ink open:flex ${isWindow ? "sheet-window h-[88dvh] max-h-none md:inset-0 md:m-auto md:h-[min(52rem,86dvh)] md:w-[min(62rem,calc(100vw-4rem))] md:rounded-sm md:border" : "max-h-[88dvh] md:inset-y-0 md:right-0 md:left-auto md:h-dvh md:max-h-none md:w-[27rem] md:border-t-0 md:border-l"}`}
    >
      <div className="shrink-0 touch-none px-4 pt-2 select-none md:pt-4" onPointerDown={grab} onPointerMove={drag} onPointerUp={release} onPointerCancel={release}>
        <div aria-hidden className="mx-auto mb-2 h-1 w-10 rounded-full bg-line md:hidden" />
        <div className="flex items-start justify-between gap-3">
          <h2 className="pt-2 text-xl leading-tight font-semibold text-balance">{title}</h2>
          <button type="button" className="btn-bare -mr-2" aria-label={t("Chiudi", "Close")} onClick={close}><Glyph name="close" /></button>
        </div>
      </div>
      <div data-scroll className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{children(close)}</div>
    </dialog>
  );
}
