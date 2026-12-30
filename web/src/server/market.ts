import type { AmmoTable, Catalog, CatalogItem, FleaItem, FleaItems, FleaItemSort, FleaPage, FleaSort, HideoutPlan, Language, Offer, OfferKind } from "../shared/types.ts";
import { bridge } from "./bridge.ts";

const PAGE_SIZE = 50;
const MAX_AGE = 15_000;

const catalogs = new Map<Language, Promise<Catalog>>();
const plans = new Map<Language, Promise<HideoutPlan>>();
const links = new Map<string, Promise<string[]>>();
const ammo = new Map<"ammo", Promise<AmmoTable>>();

function readOnce<K, T>(kept: Map<K, Promise<T>>, key: K, read: (key: K) => Promise<T>) {
  let reading = kept.get(key);
  if (!reading) {
    reading = read(key).catch((error) => {
      kept.delete(key);
      throw error;
    });
    kept.set(key, reading);
  }
  return reading;
}

/** Other mods colour the names for the game, with marks that mean nothing here */
const plain = (name: string) => name.replace(/<\/?(?:color|size|b|i|u|s|mark|alpha)\b[^>]*>/gi, "").trim();

/** Items and names only change when SPT restarts, so one read is kept */
export const getCatalog = (language: Language) =>
  readOnce(catalogs, language, async () => {
    const { items, categories } = await bridge.catalog(language);
    return { items: items.map((item) => ({ ...item, name: plain(item.name), shortName: plain(item.shortName) })), categories };
  });

/** Kept like the items, for the same reason */
export const getHideoutPlan = (language: Language) => readOnce(plans, language, bridge.hideoutPlan);

export const getAmmo = () => readOnce(ammo, "ammo", bridge.ammo);

export function forgetCatalog() {
  ammo.clear();
  catalogs.clear();
  plans.clear();
  links.clear();
}

let offers: Offer[] = [];
let readAt = 0;
let signature = "";
let reading: Promise<boolean> | null = null;

/** Read the offers again. Everybody waiting shares one read, since it is about 20 MB. */
export function refreshOffers() {
  reading ??= (async () => {
    try {
      offers = await bridge.offers();
      readAt = Date.now();
      let hash = 0n;
      for (const offer of offers) hash = Bun.hash.wyhash(offer.id + offer.quantity, hash);
      const next = String(hash);
      const changed = next !== signature;
      signature = next;
      return changed;
    } finally {
      reading = null;
    }
  })();
  return reading;
}

/** Read the offers after a change, which a read already under way may have missed */
export async function rereadOffers() {
  await reading?.catch(() => {});
  return refreshOffers();
}

export type FleaQuery = {
  /** Of the names the text is looked for in */
  language: Language;
  text: string;
  category: string;
  kind: OfferKind | "";
  sellerId: string | null;
  sort: FleaSort;
  page: number;
  tpl: string;
  /** Only what goes on or in this item, or what it goes on */
  linked: string;
  /** Only offers that ask for this item in return */
  needed: string;
};

const PER_PAGE = 60;
const money = new Set(["5449016a4bdc2d6f028b456f", "5696686a4bdc2da3298b456a", "569668774bdc2da2298b4568"]);
const isBarter = (offer: Offer) => offer.cost.some((cost) => !money.has(cost.tpl));

/** A category with all that is inside it */
function findInside(categories: Catalog["categories"], category: string) {
  const wanted = new Set([category]);
  // Parents can come after their children in the list, so repeat until nothing is added
  for (let size = 0; category && size !== wanted.size; ) {
    size = wanted.size;
    for (const entry of categories) if (entry.parent && wanted.has(entry.parent)) wanted.add(entry.id);
  }
  return wanted;
}

/** Templates the search asks for, or null when it asks for all of them */
async function findTemplates({ language, text, category, tpl, linked }: FleaQuery) {
  if (tpl) return new Set([tpl]);
  const related = linked ? new Set(await readOnce(links, linked, bridge.linked)) : null;
  if (!text && !category) return related;

  const { items, categories } = await getCatalog(language);
  const wanted = findInside(categories, category);

  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const found = items.filter((item) => {
    if (related && !related.has(item.id)) return false;
    if (category && !(item.category && wanted.has(item.category))) return false;
    const name = `${item.name} ${item.shortName}`.toLowerCase();
    return words.every((word) => name.includes(word));
  });
  return new Set(found.map((item) => item.id));
}

const order: Record<FleaSort, (a: Offer, b: Offer) => number> = {
  "price-asc": (a, b) => a.priceRub - b.priceRub,
  "price-desc": (a, b) => b.priceRub - a.priceRub,
  ending: (a, b) => a.endTime - b.endTime,
};

async function findOffers(query: FleaQuery) {
  const templates = await findTemplates(query);
  if (Date.now() - readAt > MAX_AGE) await refreshOffers();

  const now = Date.now() / 1000;
  return offers.filter(
    (offer) =>
      (!templates || templates.has(offer.tpl)) &&
      (!query.needed || offer.cost.some((cost) => cost.tpl === query.needed)) &&
      (!query.kind || offer.kind === query.kind) &&
      (!query.sellerId || offer.sellerId === query.sellerId) &&
      (offer.kind === "trader" || offer.endTime > now),
  );
}

export async function searchFlea(query: FleaQuery): Promise<FleaPage> {
  const found = (await findOffers(query)).sort(order[query.sort]);

  const lastPage = Math.max(0, Math.ceil(found.length / PAGE_SIZE) - 1);
  const page = Math.min(query.page, lastPage);
  return {
    offers: found.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE),
    total: found.length,
    page,
    pageSize: PAGE_SIZE,
  };
}

/** How far a name is from what was typed: the item itself comes before all that has its name inside */
function distance({ name, shortName }: CatalogItem, text: string) {
  const [long, short] = [name.toLowerCase(), shortName.toLowerCase()];
  if (short === text || long === text) return 0;
  if (short.startsWith(text)) return 1;
  return long.startsWith(text) ? 2 : 3;
}

/** The same search, with one line for each item instead of one for each offer */
export async function searchFleaItems({ sort, ...query }: Omit<FleaQuery, "sort"> & { sort: FleaItemSort }): Promise<FleaItems> {
  const { items: known, categories } = await getCatalog(query.language);
  const byId = new Map(known.map((item) => [item.id, item]));
  const groups = new Map<string, FleaItem>();
  // Of every category, so that each one can say how much there is in it
  for (const offer of await findOffers({ ...query, category: "", sort: "price-asc" })) {
    const group = groups.get(offer.tpl);
    const barter = isBarter(offer);
    if (!group) {
      groups.set(offer.tpl, { tpl: offer.tpl, offers: 1, lowest: offer, hasBarter: barter });
      continue;
    }
    group.offers++;
    group.hasBarter ||= barter;
    const isLowestBarter = isBarter(group.lowest);
    if (barter === isLowestBarter ? offer.priceRub < group.lowest.priceRub : isLowestBarter) group.lowest = offer;
  }

  const counts: Record<string, number> = {};
  for (const tpl of groups.keys()) {
    const category = byId.get(tpl)?.category;
    if (category) counts[category] = (counts[category] ?? 0) + 1;
  }

  const inside = query.category ? findInside(categories, query.category) : null;
  const text = query.text.toLowerCase().trim();
  const names = new Intl.Collator(query.language, { numeric: true, ignorePunctuation: true });
  const found = [...groups.values()]
    .filter(({ tpl }) => !inside || inside.has(byId.get(tpl)?.category ?? ""))
    .map((group) => ({ group, name: byId.get(group.tpl)?.name ?? "", far: text && byId.has(group.tpl) ? distance(byId.get(group.tpl)!, text) : 0 }))
    .sort((a, b) => {
      const first =
        sort === "price-asc" ? a.group.lowest.priceRub - b.group.lowest.priceRub
        : sort === "price-desc" ? b.group.lowest.priceRub - a.group.lowest.priceRub
        : sort === "offers" ? b.group.offers - a.group.offers
        : sort === "best" ? a.far - b.far
        : 0;
      return first || names.compare(a.name, b.name);
    });

  const page = Math.min(query.page, Math.max(0, Math.ceil(found.length / PER_PAGE) - 1));
  return { items: found.slice(page * PER_PAGE, (page + 1) * PER_PAGE).map(({ group }) => group), total: found.length, page, pageSize: PER_PAGE, counts };
}
