import type { BunRequest, Server } from "bun";
import type { Actions, FleaSort, Language, LinkableProfile, Me, OfferKind, PlayerStats, TradeActions } from "../shared/types.ts";
import { auth, ipHeader } from "./auth.ts";
import { bridge, RefusedError, SptOfflineError } from "./bridge.ts";
import { config } from "./config.ts";
import { getIcon } from "./icons.ts";
import { readLanguage } from "./language.ts";
import { confirmLink, getLinkedIds, getLinkedProfile, LinkError, startLink } from "./link.ts";
import { announce, type SocketData, startLive, websocket } from "./live.ts";
import { getAmmo, getCatalog, getHideoutPlan, rereadOffers, searchFlea } from "./market.ts";
import { findPage } from "./pages.ts";
import * as trades from "./trades.ts";

const fail = (status: number, error: string) => Response.json({ error }, { status });

type Context = { request: Request; language: Language; userId: string; username: string; profileId: string | null; expiresAt: Date };

async function getContext(request: Request): Promise<Context | null> {
  const found = await auth.api.getSession({ headers: request.headers });
  if (!found) return null;
  const profileId = getLinkedProfile(found.user.id);
  return {
    request,
    language: readLanguage(request, profileId),
    userId: found.user.id,
    username: found.user.displayUsername ?? found.user.name,
    profileId,
    expiresAt: found.session.expiresAt,
  };
}

/** Another website must not be able to act with a friend's cookie */
function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return origin !== null && URL.canParse(origin) && new URL(origin).host === request.headers.get("host");
}

const signedIn = (handler: (context: Context) => Promise<Response>) => async (request: Request) => {
  try {
    if (request.method !== "GET" && !isSameOrigin(request)) return fail(403, "bad_origin");
    const context = await getContext(request);
    return context ? await handler(context) : fail(401, "signed_out");
  } catch (error) {
    if (error instanceof RefusedError) return Response.json({ error: error.code, detail: error.detail }, { status: 409 });
    if (error instanceof LinkError) return fail(error.status, error.code);
    if (error instanceof SptOfflineError) return fail(503, "spt_offline");
    console.error(error);
    return fail(500, "server_error");
  }
};

async function readBody(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  return (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
}

/** What a page may ask for, and whether the market changes with it */
const actions: Record<keyof Actions, { market: boolean }> = {
  buy: { market: true },
  sell: { market: false },
  list: { market: true },
  unlist: { market: true },
  move: { market: false },
  merge: { market: false },
  split: { market: false },
  mount: { market: false },
  load: { market: false },
  unload: { market: false },
  unseal: { market: false },
  collect: { market: false },
  power: { market: false },
  craft: { market: false },
  harvest: { market: false },
  fill: { market: false },
  empty: { market: false },
  upgrade: { market: false },
  finish: { market: false },
};

const tradeActions: Record<keyof TradeActions, (profileId: string, body: Record<string, unknown>) => unknown> = {
  propose: trades.propose,
  accept: trades.accept,
  decline: trades.decline,
  cancel: trades.cancel,
  seen: trades.markSeen,
};

const isId = (text: string) => /^[0-9a-f]{24}$/.test(text);

/** For what is big and the same for everybody */
const zipped = (data: unknown) =>
  new Response(Bun.gzipSync(JSON.stringify(data)), { headers: { "Content-Type": "application/json", "Content-Encoding": "gzip" } });

async function serveSite(request: Request) {
  const address = new URL(request.url).pathname;
  const file = await findPage(address);
  if (file === null) return fail(400, "bad_address");
  const page = file ?? (await findPage("/index.html"));
  if (!page) return new Response("The page is not built yet: run bun run build", { status: 503 });
  page.headers.set("Cache-Control", file && address.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache");
  return page;
}

const server = Bun.serve<SocketData>({
  port: config.port,
  hostname: config.host,
  maxRequestBodySize: 64 * 1024,
  websocket,
  routes: {
    "/api/auth/*": (request: Request, server: Server<SocketData>) => {
      const headers = new Headers(request.headers);
      headers.set(ipHeader, server.requestIP(request)?.address ?? "unknown");
      return auth.handler(new Request(request, { headers }));
    },

    "/api/me": {
      GET: signedIn(async ({ username, profileId }) => {
        const profiles = await bridge.profiles().catch(() => null);
        return Response.json({
          username,
          linkedProfileId: profileId,
          profile: profiles?.find((profile) => profile.id === profileId) ?? null,
          sptOnline: profiles !== null,
        } satisfies Me);
      }),
    },

    "/api/profiles": {
      GET: signedIn(async () => {
        const linked = getLinkedIds();
        const profiles = await bridge.profiles();
        return Response.json(
          profiles.map((profile) => ({ ...profile, linked: linked.has(profile.id) })) satisfies LinkableProfile[],
        );
      }),
    },

    "/api/players": {
      GET: signedIn(async () => {
        const linked = getLinkedIds();
        const players = await bridge.players();
        return Response.json(players.map((player) => ({ ...player, linked: linked.has(player.id) })) satisfies PlayerStats[]);
      }),
    },

    "/api/link/start": {
      POST: signedIn(async ({ request, userId, language }) => {
        await startLink(userId, String((await readBody(request)).profileId ?? ""), language);
        return Response.json({ ok: true });
      }),
    },

    "/api/link/confirm": {
      POST: signedIn(async ({ request, userId }) => {
        const error = confirmLink(userId, String((await readBody(request)).code ?? "").replace(/\D/g, ""));
        if (error) throw error;
        return Response.json({ ok: true });
      }),
    },

    "/api/catalog": {
      GET: signedIn(async ({ language }) => zipped(await getCatalog(language))),
    },

    "/api/ammo": {
      GET: signedIn(async () => zipped(await getAmmo())),
    },

    "/api/needs": {
      GET: signedIn(async ({ profileId, language }) =>
        profileId ? Response.json(await bridge.needs(profileId, language)) : fail(409, "not_linked"),
      ),
    },

    "/api/hideout/plan": {
      GET: signedIn(async ({ language }) => zipped(await getHideoutPlan(language))),
    },

    "/api/hideout": {
      GET: signedIn(async ({ profileId, language }) =>
        profileId
          ? new Response(await bridge.hideoutText(profileId, language), { headers: { "Content-Type": "application/json" } })
          : fail(409, "not_linked"),
      ),
    },

    "/api/stash": {
      GET: signedIn(async ({ profileId }) =>
        profileId ? Response.json(await bridge.stash(profileId)) : fail(409, "not_linked"),
      ),
    },

    "/api/flea": {
      GET: signedIn(async ({ request, profileId, language }) => {
        const params = new URL(request.url).searchParams;
        const pick = <T extends string>(name: string, allowed: readonly T[], fallback: T) =>
          allowed.find((value) => value === params.get(name)) ?? fallback;
        const item = (name: string) => (isId(params.get(name) ?? "") ? params.get(name)! : "");
        const page = await searchFlea({
          language,
          text: (params.get("q") ?? "").slice(0, 80),
          category: params.get("category") ?? "",
          tpl: params.get("tpl") ?? "",
          linked: item("linked"),
          needed: item("needed"),
          kind: pick<OfferKind | "">("kind", ["trader", "player", "bot"], ""),
          sellerId: params.has("mine") ? (profileId ?? "none") : null,
          sort: pick<FleaSort>("sort", ["price-asc", "price-desc", "ending"], "price-asc"),
          page: Math.max(0, Math.trunc(Number(params.get("page")) || 0)),
        });
        return Response.json(page);
      }),
    },

    "/api/quote": {
      GET: signedIn(async ({ request, profileId }) => {
        if (!profileId) return fail(409, "not_linked");
        const params = new URL(request.url).searchParams;
        const price = Math.trunc(Number(params.get("price"))) || 0;
        return Response.json(await bridge.quote(profileId, params.get("item") ?? "", price));
      }),
    },

    "/api/fits": {
      GET: signedIn(async ({ request, profileId }) => {
        const item = new URL(request.url).searchParams.get("item") ?? "";
        if (!isId(item)) return fail(400, "bad_request");
        return profileId ? Response.json(await bridge.fits(profileId, item)) : fail(409, "not_linked");
      }),
    },

    "/api/options": {
      GET: signedIn(async ({ request, profileId }) => {
        const params = new URL(request.url).searchParams;
        const [item, slot] = [params.get("item") ?? "", params.get("slot") ?? ""];
        if (!isId(item) || !/^\w{1,40}$/.test(slot)) return fail(400, "bad_request");
        return profileId ? Response.json(await bridge.options(profileId, item, slot)) : fail(409, "not_linked");
      }),
    },

    "/api/act/:action": {
      POST: signedIn(async ({ request, profileId }) => {
        if (!profileId) return fail(409, "not_linked");
        const name = new URL(request.url).pathname.split("/").at(-1) ?? "";
        if (!Object.hasOwn(actions, name)) return fail(404, "not_found");
        const result = await bridge.act(profileId, name, await readBody(request));
        announce(profileId, "stash");
        if (name === "collect") announce(profileId, "mail");
        if (actions[name as keyof Actions].market) {
          // The change is done, so trouble reading the offers must not make it look failed
          await rereadOffers().catch(console.error);
          announce("all", "flea");
        }
        return Response.json(result);
      }),
    },

    "/api/mail": {
      GET: signedIn(async ({ profileId, language }) =>
        profileId ? Response.json(await bridge.waitingMail(profileId, language)) : fail(409, "not_linked"),
      ),
    },

    "/api/raid": {
      GET: signedIn(async ({ profileId }) =>
        profileId ? Response.json(await bridge.raid(profileId)) : fail(409, "not_linked"),
      ),
    },

    "/api/raid/quests": {
      GET: signedIn(async ({ profileId, language }) =>
        profileId ? Response.json(await bridge.raidQuests(profileId, language)) : fail(409, "not_linked"),
      ),
    },

    "/api/raid/flare": {
      POST: signedIn(async ({ request, profileId }) => {
        if (!profileId) return fail(409, "not_linked");
        const { x, z, floor } = await readBody(request);
        if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isInteger(floor)) return fail(400, "bad_request");
        await bridge.flare(profileId, { x, z, floor });
        return Response.json({ ok: true });
      }),
    },

    "/api/loading": {
      GET: signedIn(async ({ profileId }) =>
        profileId ? Response.json((await bridge.loadings(-1)).loadings[profileId] ?? null) : fail(409, "not_linked"),
      ),
    },

    "/api/maps/:name": {
      GET: signedIn(async ({ request }) => {
        const name = new URL(request.url).pathname.split("/").at(-1) ?? "";
        if (!/^[a-z0-9_]{1,40}$/.test(name)) return fail(404, "not_found");
        return new Response(await bridge.mapPicture(name), {
          headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=3600" },
        });
      }),
    },

    "/api/trades": {
      GET: signedIn(async ({ profileId }) =>
        profileId ? Response.json(await trades.listTrades(profileId)) : fail(409, "not_linked"),
      ),
    },

    "/api/trades/:action": {
      POST: signedIn(async ({ request, profileId }) => {
        if (!profileId) return fail(409, "not_linked");
        const name = new URL(request.url).pathname.split("/").at(-1) ?? "";
        if (!Object.hasOwn(tradeActions, name)) return fail(404, "not_found");
        await tradeActions[name as keyof TradeActions](profileId, await readBody(request));
        return Response.json({ ok: true });
      }),
    },

    "/api/*": () => fail(404, "not_found"),
    "/icons/:name": (request: BunRequest<"/icons/:name">) => getIcon(request.params.name),

    "/ws": async (request: Request, server: Server<SocketData>) => {
      if (!isSameOrigin(request)) return fail(403, "bad_origin");
      const context = await getContext(request);
      if (!context) return fail(401, "signed_out");
      const data = { userId: context.userId, profileId: context.profileId, expiresAt: context.expiresAt.getTime() };
      return server.upgrade(request, { data }) ? undefined : fail(400, "not_a_websocket");
    },
  },
  fetch: serveSite,
});

startLive(server);

// Opened by the SPT server: close together with it
const parent = Number(process.argv.find((argument) => argument.startsWith("--parent="))?.split("=")[1]);
if (parent)
  setInterval(() => {
    try {
      process.kill(parent, 0);
    } catch {
      process.exit(0);
    }
  }, 1000);

console.log(`Tarkompanion: http://localhost:${server.port}  (SPT: ${config.sptDir})`);
