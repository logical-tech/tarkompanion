import type { Server, ServerWebSocket } from "bun";
import type { LiveEvent, LiveNews } from "../shared/types.ts";
import { bridge, SptOfflineError } from "./bridge.ts";
import { forgetCatalog, refreshOffers } from "./market.ts";

export type SocketData = { userId: string; profileId: string | null; expiresAt: number };

const sockets = new Set<ServerWebSocket<SocketData>>();
const stashes = new Map<string, string>();
const mails = new Map<string, string>();
let profiles = "";
let sptOnline: boolean | null = null;

export const websocket = {
  data: {} as SocketData,
  open(socket: ServerWebSocket<SocketData>) {
    sockets.add(socket);
    socket.subscribe("all");
    if (socket.data.profileId) socket.subscribe(socket.data.profileId);
  },
  close(socket: ServerWebSocket<SocketData>) {
    sockets.delete(socket);
  },
  message() {},
};

let send = (_topic: string, _event: LiveEvent) => {};

/** Tell the pages of a profile, or of everybody, what has just changed */
export const announce = (topic: string, event: LiveEvent) => send(topic, event);

/** The game says how far a loading is twice a second, and the pages have to know at once */
async function followLoadings(server: Server<SocketData>) {
  let version = -1;
  let known: Record<string, string> = {};
  for (;;) {
    if (sockets.size === 0) {
      await Bun.sleep(1000);
      continue;
    }
    try {
      const next = await bridge.loadings(version);
      const texts: typeof known = {};
      for (const [id, loading] of Object.entries(next.loadings)) texts[id] = JSON.stringify({ loading } satisfies LiveNews);
      for (const id of new Set([...Object.keys(known), ...Object.keys(texts)]))
        if (known[id] !== texts[id]) server.publish(id, texts[id] ?? JSON.stringify({ loading: null } satisfies LiveNews));
      known = texts;
      version = next.version;
    } catch (error) {
      if (!(error instanceof SptOfflineError)) console.error(error);
      await Bun.sleep(3000);
    }
  }
}

/** Watch SPT while somebody has the site open, and tell their pages what to read again */
export function startLive(server: Server<SocketData>) {
  send = (topic, event) => void server.publish(topic, event);

  const setOnline = (online: boolean) => {
    if (sptOnline === online) return;
    if (sptOnline !== null) {
      forgetCatalog();
      send("all", "spt");
    }
    sptOnline = online;
  };

  const watch = (seconds: number, check: () => Promise<void>) => {
    const run = async () => {
      if (sockets.size > 0) {
        try {
          await check();
          setOnline(true);
        } catch (error) {
          if (error instanceof SptOfflineError) setOnline(false);
          else console.error(error);
        }
      }
      setTimeout(run, seconds * 1000);
    };
    void run();
  };

  watch(4, async () => {
    for (const socket of sockets) if (socket.data.expiresAt < Date.now()) socket.close(4001, "session expired");

    const next = JSON.stringify(await bridge.profiles());
    if (profiles && next !== profiles) send("all", "profiles");
    profiles = next;

    const open = new Set([...sockets].flatMap((socket) => socket.data.profileId ?? []));
    for (const known of [stashes, mails]) for (const id of known.keys()) if (!open.has(id)) known.delete(id);
    for (const id of open) {
      const stash = await bridge.stashText(id);
      if (stashes.has(id) && stashes.get(id) !== stash) send(id, "stash");
      stashes.set(id, stash);

      const mail = await bridge.waitingMailText(id);
      if (mails.has(id) && mails.get(id) !== mail) send(id, "mail");
      mails.set(id, mail);
    }
  });

  void followLoadings(server);

  watch(15, async () => {
    if (await refreshOffers()) send("all", "flea");
  });
}
