import { useLayoutEffect, useSyncExternalStore } from "react";

/** The page is in the address, so Back works, a reload stays in place and a link can be sent to a friend */
export type View = "stash" | "flea" | "trades" | "mail" | "players" | "map" | "hideout" | "ammo" | "needed" | "quests" | "story" | "kits" | "admin";
const paths: Record<View, string> = { stash: "/", flea: "/flea", trades: "/trades", mail: "/mail", players: "/ranking", map: "/map", hideout: "/hideout", ammo: "/ammo", needed: "/needed", quests: "/quests", story: "/story", kits: "/kits", admin: "/admin" };
/** Addresses of before the page had two languages, still in bookmarks */
const old: Record<string, View> = { "/scambi": "trades", "/posta": "mail", "/classifica": "players", "/mappa": "map", "/rifugio": "hideout" };

history.scrollRestoration = "manual";

let current = location.pathname + location.search;
const listeners = new Set<() => void>();
const scrolls = new Map<string, number>();
/** The page Back leads to, when it is one of this site */
let previous: string | undefined;
/** Where each section was left */
const left = new Map<View, string>();

const viewOf = (url: string) => {
  const path = url.split("?")[0]!;
  return (Object.keys(paths) as View[]).find((view) => paths[view] === path) ?? old[path] ?? "stash";
};

function show(url: string) {
  scrolls.set(current, scrollY);
  left.set(viewOf(current), current);
  current = url;
  for (const listener of listeners) listener();
}

addEventListener("popstate", () => {
  previous = undefined;
  show(location.pathname + location.search);
});

export function go(view: View, params: Record<string, string> = {}, replace = false) {
  const search = new URLSearchParams(Object.entries(params).filter(([, value]) => value)).toString();
  const url = paths[view] + (search && `?${search}`);
  if (url === current) return;
  // Typing in a search box is one step, not one for each letter
  try {
    history[replace ? "replaceState" : "pushState"](null, "", url);
  } catch {
    // Safari refuses too many changes in a row. The page goes on, only the address stays behind.
  }
  if (!replace) {
    scrolls.delete(url);
    previous = current;
  }
  show(url);
}

/** Go to a section as it was left. Choosing the one already open starts it over. */
export function goToView(view: View) {
  if (view === viewOf(current)) {
    go(view);
    return scrollTo({ top: 0, behavior: "smooth" });
  }
  const url = left.get(view) ?? paths[view];
  history.pushState(null, "", url);
  previous = current;
  show(url);
}

/** From an item back to the list it was chosen in, with its filters and height, or to the whole market */
export function backToFlea() {
  if (previous && viewOf(previous) === "flea" && !previous.includes("tpl=")) history.back();
  else go("flea");
}

export function useRoute() {
  const url = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
  return { url, view: viewOf(url), params: Object.fromEntries(new URLSearchParams(url.split("?")[1] ?? "")) as Record<string, string | undefined> };
}

/** Back to the height a page was left at. Changes that only refine the page keep the height. */
export function useScroll(page: string) {
  useLayoutEffect(() => {
    // New browsers answer with a promise, which an effect must not return
    void scrollTo(0, scrolls.get(current) ?? 0);
  }, [page]);
}
