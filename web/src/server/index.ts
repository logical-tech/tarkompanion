import type { BunRequest, Server } from "bun";
import type { Actions, AdminData, FleaItemSort, FleaSort, Language, LinkableProfile, Me, OfferKind, PlayerStats, TradeActions } from "../shared/types.ts";
import { assignProfile, createUser, isAdmin, listUsers, removeUser, resetPassword, syncAdmin } from "./admin.ts";
import { auth, ipHeader } from "./auth.ts";
import { bridge, RefusedError, SptOfflineError } from "./bridge.ts";
import { config } from "./config.ts";
import { getIcon } from "./icons.ts";
import { readLanguage } from "./language.ts";
import { claimNewcomer, confirmLink, getActiveProfile, getLinkedIds, getProfileIds, LinkError, listNewcomers, startLink, unlinkProfile, useProfile } from "./link.ts";
import { announce, type SocketData, startLive, websocket } from "./live.ts";
import { getAmmo, getCatalog, getHideoutPlan, rereadOffers, searchFlea, searchFleaItems } from "./market.ts";
import { findPage } from "./pages.ts";
import { isPlace, readPlan, savePlan } from "./plans.ts";
import { getRelief } from "./relief.ts";
import { readRoster } from "./roster.ts";
import * as trades from "./trades.ts";
import { applyUpdate, check, choose, forget, getUpdates, hasUpdateNews, installNow, startUpdates } from "./updates.ts";

const fail = (status: number, error: string) => Response.json({ error }, { status });

type Context = { request: Request; language: Language; userId: string; username: string; profileId: string | null; expiresAt: Date };

async function getContext(request: Request): Promise<Context | null> {
  const found = await auth.api.getSession({ headers: request.headers });
  if (!found) return null;
  const profileId = await getActiveProfile(found.user.id, request);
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

/** For the administrator alone, who needs no code and nobody's consent */
const adminOnly = (handler: (body: Record<string, unknown>) => Promise<unknown> | unknown) => ({
  POST: signedIn(async ({ request, userId }) => {
    if (!isAdmin(userId)) return fail(403, "not_admin");
    await handler(await readBody(request));
    // Who is on the site sees at once which profiles they have now
    announce("all", "profiles");
    return Response.json({ ok: true });
  }),
});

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
  kit: { market: true },
  questaccept: { market: false },
  questhandover: { market: false },
  questcomplete: { market: false },
  questacceptall: { market: false },
  questcompleteall: { market: false },
  questreplace: { market: false },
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
/** What a game has measured never changes: the address tells which one it is. It comes compressed, and stays so. */
const sheets = (file: ArrayBuffer) =>
  new Response(file, { headers: { "Content-Type": "application/octet-stream", "Content-Encoding": "gzip", "Cache-Control": "private, max-age=31536000, immutable" } });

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
    "/api/auth/*": async (request: Request, server: Server<SocketData>) => {
      // A password just changed in tarkompanion.json has to work
      if (request.url.includes("/sign-in/")) await syncAdmin();
      const headers = new Headers(request.headers);
      headers.set(ipHeader, server.requestIP(request)?.address ?? "unknown");
      return auth.handler(new Request(request, { headers }));
    },

    // The only thing told to who has not signed in: the land behind that page
    "/api/relief": async (request: Request) => {
      const place = new URL(request.url).searchParams.get("place");
      const file = await getRelief(place !== null && isPlace(place) ? place : null);
      return file ? new Response(file, { headers: { "Content-Type": "application/octet-stream", "Content-Encoding": "gzip", "Cache-Control": "no-store" } }) : new Response(null, { status: 204 });
    },

    "/api/me": {
      GET: signedIn(async ({ username, userId, profileId }) => {
        const [profiles, roster] = await Promise.all([bridge.profiles().catch(() => null), readRoster()]);
        return Response.json({
          username,
          isAdmin: isAdmin(userId),
          linkedProfileId: profileId,
          profile: profiles?.find((profile) => profile.id === profileId) ?? null,
          profiles: getProfileIds(userId).map((id) => ({ id, game: roster?.find((profile) => profile.id === id) ?? null })),
          sptOnline: profiles !== null,
          awaited: roster?.find((profile) => profile.id === profileId && !profile.hasCharacter) ?? null,
          version: config.version,
          hasUpdateNews: isAdmin(userId) && hasUpdateNews(),
        } satisfies Me);
      }),
    },

    "/api/profile/use": {
      POST: signedIn(async ({ request, userId }) => {
        const profileId = String((await readBody(request)).profileId ?? "");
        if (!getProfileIds(userId).includes(profileId)) return fail(404, "unknown_profile");
        return Response.json({ ok: true }, { headers: useProfile(userId, profileId) });
      }),
    },

    "/api/profile/unlink": {
      POST: signedIn(async ({ request, userId }) => {
        unlinkProfile(userId, String((await readBody(request)).profileId ?? ""));
        return Response.json({ ok: true });
      }),
    },

    "/api/admin": {
      GET: signedIn(async ({ userId }) =>
        isAdmin(userId) ? Response.json({ users: listUsers(), profiles: await readRoster() } satisfies AdminData) : fail(403, "not_admin"),
      ),
    },
    "/api/admin/updates": {
      GET: signedIn(async ({ userId }) => (isAdmin(userId) ? Response.json(getUpdates()) : fail(403, "not_admin"))),
    },
    "/api/admin/updates/mode": adminOnly((body) => choose(String(body.mode ?? ""))),
    "/api/admin/updates/check": adminOnly(() => check()),
    "/api/admin/updates/install": adminOnly(() => installNow()),
    "/api/admin/updates/cancel": adminOnly(() => forget()),
    "/api/admin/create": adminOnly((body) => createUser(String(body.username ?? "").trim(), String(body.password ?? ""))),
    "/api/admin/password": adminOnly((body) => resetPassword(String(body.userId ?? ""), String(body.password ?? ""))),
    "/api/admin/remove": adminOnly((body) => removeUser(String(body.userId ?? ""))),
    "/api/admin/assign": adminOnly(async (body) => {
      const [profileId, userId] = [String(body.profileId ?? ""), body.userId === null ? null : String(body.userId ?? "")];
      // Taking away also works for one that is no longer on the server
      if (userId !== null && !(await bridge.roster()).some((profile) => profile.id === profileId)) throw new LinkError("unknown_profile", 404);
      assignProfile(profileId, userId);
    }),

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

    "/api/newcomers": {
      GET: signedIn(async ({ userId }) => Response.json(await listNewcomers(isAdmin(userId)))),
    },

    "/api/link/claim": {
      POST: signedIn(async ({ request, userId }) => {
        const profileId = String((await readBody(request)).profileId ?? "");
        await claimNewcomer(userId, profileId, isAdmin(userId));
        return Response.json({ ok: true }, { headers: useProfile(userId, profileId) });
      }),
    },

    "/api/link/confirm": {
      POST: signedIn(async ({ request, userId }) => {
        const linked = confirmLink(userId, String((await readBody(request)).code ?? "").replace(/\D/g, ""));
        if (linked instanceof LinkError) throw linked;
        return Response.json({ ok: true }, { headers: useProfile(userId, linked) });
      }),
    },

    "/api/catalog": {
      GET: signedIn(async ({ language }) => zipped(await getCatalog(language))),
    },

    "/api/ammo": {
      GET: signedIn(async () => zipped(await getAmmo())),
    },

    "/api/kits": {
      GET: signedIn(async ({ profileId, request }) => {
        if (!profileId) return fail(409, "not_linked");
        const params = new URL(request.url).searchParams;
        const [state, aim, quiet, weapon, style] = ["state", "aim", "quiet", "weapon", "style"].map((name) => params.get(name) ?? "") as [string, string, string, string, string];
        const magazine = params.get("magazine") || "auto";
        const count = params.get("count") || "0";
        // They become part of an address
        if (!/^(new|used)$/.test(state) || !/^(auto|close|long|[0-9a-f]{24})$/.test(aim) || !/^(any|yes|no)$/.test(quiet)) return fail(400, "bad_request");
        if (!weapon) return zipped(await bridge.kits(profileId, state, aim, quiet));
        return /^[0-9a-f]{24}$/.test(weapon) && /^[a-z]+$/.test(style) && /^(auto|[0-9a-f]{24})$/.test(magazine) && /^\d{1,2}$/.test(count) ? Response.json(await bridge.kit(profileId, state, aim, quiet, weapon, style, magazine, count)) : fail(400, "bad_request");
      }),
    },

    "/api/kitset": {
      GET: signedIn(async ({ profileId, request }) => {
        if (!profileId) return fail(409, "not_linked");
        const params = new URL(request.url).searchParams;
        const [state, key, magazine, count] = ["state", "key", "magazine", "count"].map((name) => params.get(name) ?? "") as [string, string, string, string];
        if (!/^(new|used)$/.test(state) || !/^[a-z]+$/.test(key) || !/^[0-9a-f]{24}$/.test(magazine) || !/^\d{1,2}$/.test(count)) return fail(400, "bad_request");
        return Response.json(await bridge.kitSet(profileId, state, key, magazine, count));
      }),
    },

    "/api/story": {
      GET: signedIn(async ({ profileId }) => (profileId ? Response.json(await bridge.story(profileId)) : fail(409, "not_linked"))),
    },

    "/api/needs": {
      GET: signedIn(async ({ profileId, language }) =>
        profileId ? Response.json(await bridge.needs(profileId, language)) : fail(409, "not_linked"),
      ),
    },

    "/api/quests": {
      GET: signedIn(async ({ profileId, language }) =>
        profileId ? Response.json(await bridge.quests(profileId, language)) : fail(409, "not_linked"),
      ),
    },

    "/api/quests/:id": {
      GET: signedIn(async ({ request, profileId, language }) => {
        if (!profileId) return fail(409, "not_linked");
        const id = new URL(request.url).pathname.split("/").at(-1) ?? "";
        return isId(id) ? Response.json(await bridge.quest(profileId, id, language)) : fail(404, "not_found");
      }),
    },

    "/api/looks/:name/state": {
      GET: signedIn(async ({ request, profileId }) => {
        if (!profileId) return fail(409, "not_linked");
        const name = new URL(request.url).pathname.split("/").at(-2) ?? "";
        return /^-?\d{1,10}$/.test(name) ? Response.json(await bridge.lookState(profileId, name)) : fail(404, "not_found");
      }),
    },

    "/api/looks/:name": {
      GET: signedIn(async ({ request }) => {
        const name = new URL(request.url).pathname.split("/").at(-1) ?? "";
        const picture = /^-?\d{1,10}$/.test(name) ? await bridge.look(name).catch(() => null) : null;
        if (!picture) return fail(404, "not_found");
        return new Response(await picture.arrayBuffer(), { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=86400" } });
      }),
    },

    "/api/pictures/:kind/:name": {
      GET: signedIn(async ({ request }) => {
        const [kind = "", name = ""] = new URL(request.url).pathname.split("/").slice(-2);
        if (!["quest", "trader"].includes(kind) || !/^[\w-]{1,64}$/.test(name)) return fail(404, "not_found");
        const picture = await bridge.picture(kind, name).catch(() => null);
        if (!picture) return fail(404, "not_found");
        return new Response(await picture.arrayBuffer(), {
          headers: { "Content-Type": picture.headers.get("Content-Type") ?? "image/jpeg", "Cache-Control": "private, max-age=86400" },
        });
      }),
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
        const query = {
          language,
          text: (params.get("q") ?? "").slice(0, 80),
          category: params.get("category") ?? "",
          tpl: params.get("tpl") ?? "",
          linked: item("linked"),
          needed: item("needed"),
          kind: pick<OfferKind | "">("kind", ["trader", "player", "bot"], ""),
          sellerId: params.has("mine") ? (profileId ?? "none") : null,
          page: Math.max(0, Math.trunc(Number(params.get("page")) || 0)),
        };
        if (params.has("items")) return zipped(await searchFleaItems({ ...query, sort: pick<FleaItemSort>("sort", ["best", "name", "offers", "price-asc", "price-desc"], "offers") }));
        return Response.json(await searchFlea({ ...query, sort: pick<FleaSort>("sort", ["price-asc", "price-desc", "ending"], "price-asc") }));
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

    "/api/raid/vitals": {
      GET: signedIn(async ({ profileId }) =>
        profileId ? Response.json(await bridge.vitals(profileId)) : fail(409, "not_linked"),
      ),
    },

    "/api/raid/use": {
      POST: signedIn(async ({ request, profileId }) => {
        if (!profileId) return fail(409, "not_linked");
        const { item } = await readBody(request);
        if (typeof item !== "string" || !isId(item)) return fail(400, "bad_request");
        await bridge.use(profileId, { item });
        return Response.json({ ok: true });
      }),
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

    "/api/atlas": {
      GET: signedIn(async ({ profileId }) =>
        profileId ? Response.json(await bridge.atlas(profileId)) : fail(409, "not_linked"),
      ),
    },

    "/api/atlas/:name": {
      GET: signedIn(async ({ request, profileId, language }) => {
        if (!profileId) return fail(409, "not_linked");
        const name = new URL(request.url).pathname.split("/").at(-1) ?? "";
        return isPlace(name) ? Response.json(await bridge.atlasPlace(profileId, name, language)) : fail(404, "not_found");
      }),
    },

    "/api/sketches/:name": {
      GET: signedIn(async ({ request }) => {
        const name = new URL(request.url).pathname.split("/").at(-1) ?? "";
        return isPlace(name) ? zipped(await bridge.sketch(name)) : fail(404, "not_found");
      }),
    },

    "/api/plans/:name": {
      GET: signedIn(async ({ request, userId }) => {
        const name = new URL(request.url).pathname.split("/").at(-1) ?? "";
        return isPlace(name) ? Response.json(readPlan(userId, name)) : fail(404, "not_found");
      }),
      POST: signedIn(async ({ request, userId, profileId }) => {
        const name = new URL(request.url).pathname.split("/").at(-1) ?? "";
        if (!isPlace(name) || !savePlan(userId, name, (await readBody(request)).stops)) return fail(400, "bad_request");
        // The phone follows what is planned on the PC
        if (profileId) announce(profileId, "plans");
        return Response.json({ ok: true });
      }),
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

    "/api/maps/:name/whole": {
      GET: signedIn(async ({ request }) => {
        const name = new URL(request.url).pathname.split("/").at(-2) ?? "";
        return isPlace(name) ? sheets(await bridge.mapWhole(name)) : fail(404, "not_found");
      }),
    },

    "/api/maps/:name/parts": {
      GET: signedIn(async ({ request }) => {
        const name = new URL(request.url).pathname.split("/").at(-2) ?? "";
        return isPlace(name) ? Response.json(await bridge.mapParts(name)) : fail(404, "not_found");
      }),
    },

    "/api/maps/:name/parts/:part": {
      GET: signedIn(async ({ request }) => {
        const [name = "", , part = ""] = new URL(request.url).pathname.split("/").slice(-3);
        return isPlace(name) && /^\d{1,4}(-\d{1,4}){2,3}$/.test(part) ? sheets(await bridge.mapPart(name, part)) : fail(404, "not_found");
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
await syncAdmin();
setInterval(syncAdmin, 5000);
startUpdates();

// Opened by the SPT server: close together with it
const parent = Number(process.argv.find((argument) => argument.startsWith("--parent="))?.split("=")[1]);
if (parent)
  setInterval(() => {
    try {
      process.kill(parent, 0);
    } catch {
      // Nothing of the mod is in use now
      applyUpdate();
      process.exit(0);
    }
  }, 1000);

console.log(`Tarkompanion: http://localhost:${server.port}  (SPT: ${config.sptDir})`);
