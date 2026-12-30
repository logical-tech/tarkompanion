import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

export const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
export const isStill = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function useMedia(query: string) {
  const subscribe = useCallback(
    (listener: () => void) => {
      const media = matchMedia(query);
      media.addEventListener("change", listener);
      return () => media.removeEventListener("change", listener);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => matchMedia(query).matches);
}
export const useIsWide = () => useMedia("(width >= 64rem)");

/** The last value that was there, for a panel that is still leaving when what it shows is gone */
export function useLast<T>(value: T | undefined | null) {
  const last = useRef(value);
  if (value != null) last.current = value;
  return last.current;
}

/**
 *  Rows of a list that come, go and change place without jumping. Children need a data-key and the list position: relative.
 *  A list that changes completely, such as another page of results, is left alone.
 */
export function useListMotion<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const before = useRef(new Map<string, { element: HTMLElement; left: number; top: number; width: number }>());

  useLayoutEffect(() => {
    const list = ref.current;
    const now: typeof before.current = new Map();
    for (const element of (list?.children ?? []) as Iterable<HTMLElement>)
      if (element.dataset.key)
        now.set(element.dataset.key, { element, left: element.offsetLeft, top: element.offsetTop, width: element.offsetWidth });
    const old = before.current;
    before.current = now;
    if (!list || !old.size || isStill()) return;

    const kept = [...now.keys()].filter((key) => old.has(key)).length;
    if (kept === 0 && now.size > 0) return;

    for (const [key, { element, left, top }] of now) {
      const was = old.get(key);
      if (!was) {
        element.animate([{ opacity: 0, translate: "0 -6px" }, {}], { duration: 250, easing: EASE });
        continue;
      }
      const [dx, dy] = [was.left - left, was.top - top];
      if (dx || dy) element.animate([{ translate: `${dx}px ${dy}px` }, {}], { duration: 250, easing: EASE });
    }
    for (const [key, { element, left, top, width }] of old) {
      if (now.has(key)) continue;
      // React is done with this row, so the node itself can fade where it was
      const ghost = element.cloneNode(true) as HTMLElement;
      delete ghost.dataset.key;
      ghost.inert = true;
      ghost.ariaHidden = "true";
      Object.assign(ghost.style, { position: "absolute", left: `${left}px`, top: `${top}px`, width: `${width}px`, pointerEvents: "none" });
      list.append(ghost);
      ghost.animate([{}, { opacity: 0, translate: "0 -4px" }], { duration: 150, easing: "ease-out", fill: "forwards" }).finished.finally(() => ghost.remove());
    }
  });
  return ref;
}

/** Put the slider of a group of options on the chosen one. It travels only after the first time. */
export function useSlider<T extends HTMLElement>(chosen: string) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    const slider = box?.querySelector<HTMLElement>(":scope > .slider");
    if (!box || !slider) return;
    const place = () => {
      const target = box.querySelector<HTMLElement>("[data-chosen]");
      slider.style.setProperty("--x", `${target?.offsetLeft ?? 0}px`);
      slider.style.setProperty("--w", `${target?.offsetWidth ?? 0}px`);
    };
    place();
    const frame = requestAnimationFrame(() => slider.toggleAttribute("data-ready", true));
    const observer = new ResizeObserver(place);
    observer.observe(box);
    for (const child of box.children) observer.observe(child);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [chosen]);
  return ref;
}

export type NavPlace = "side" | "top";
type Nav = { place: NavPlace; isOpen: boolean };

/** Where the sections are on a wide screen, and whether the ones at the side are out of the way */
export function useNav() {
  const [nav, setNav] = useState<Nav>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("nav") ?? "{}") as Partial<Nav> | null;
      return { place: saved?.place === "top" ? "top" : "side", isOpen: saved?.isOpen !== false };
    } catch {
      return { place: "side", isOpen: true };
    }
  });
  const change = (part: Partial<Nav>) => {
    const next = { ...nav, ...part };
    setNav(next);
    try {
      localStorage.setItem("nav", JSON.stringify(next));
    } catch {
      // Private browsing: it lasts until the page is closed
    }
  };
  return [nav, change] as const;
}

export type Theme = "classic" | "oled";
const grounds: Record<Theme, string> = { classic: "#1b1d18", oled: "#000000" };

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.dataset.theme === "oled" ? "oled" : "classic"));
  const change = (next: Theme) => {
    const apply = () => {
      document.documentElement.dataset.theme = next;
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", grounds[next]);
    };
    setTheme(next);
    try {
      localStorage.setItem("theme", next);
    } catch {
      // Private browsing: it lasts until the page is closed
    }
    if (document.startViewTransition && !isStill()) document.startViewTransition(apply);
    else apply();
  };
  return [theme, change] as const;
}
