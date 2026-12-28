import type { AmmoTable, Catalog, FleaPage, FleaSort, HideoutPlan, Language, Offer, OfferKind } from "../shared/types.ts";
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

/** Items and names only change when SPT restarts, so one read is kept */
export const getCatalog = (language: Language) => readOnce(catalogs, language, bridge.catalog);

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

/** Templates the search asks for, or null when it asks for all of them */
async function findTemplates({ language, text, category, tpl, linked }: FleaQuery) {
  if (tpl) return new Set([tpl]);
  const related = linked ? new Set(await readOnce(links, linked, bridge.linked)) : null;
  if (!text && !category) return related;

  const { items, categories } = await getCatalog(language);
  const wanted = new Set([category]);
  // Parents can come after their children in the list, so repeat until nothing is added
  for (let size = 0; category && size !== wanted.size; ) {
    size = wanted.size;
    for (const entry of categories) if (entry.parent && wanted.has(entry.parent)) wanted.add(entry.id);
  }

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

export async function searchFlea(query: FleaQuery): Promise<FleaPage> {
  const templates = await findTemplates(query);
  if (Date.now() - readAt > MAX_AGE) await refreshOffers();

  const now = Date.now() / 1000;
  const found = offers
    .filter(
      (offer) =>
        (!templates || templates.has(offer.tpl)) &&
        (!query.needed || offer.cost.some((cost) => cost.tpl === query.needed)) &&
        (!query.kind || offer.kind === query.kind) &&
        (!query.sellerId || offer.sellerId === query.sellerId) &&
        (offer.kind === "trader" || offer.endTime > now),
    )
    .sort(order[query.sort]);

  const lastPage = Math.max(0, Math.ceil(found.length / PAGE_SIZE) - 1);
  const page = Math.min(query.page, lastPage);
  return {
    offers: found.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE),
    total: found.length,
    page,
    pageSize: PAGE_SIZE,
  };
}
