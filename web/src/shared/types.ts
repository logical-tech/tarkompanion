export type Condition = { now: number | null; max: number | null } | null;

export type GameProfile = {
  id: string;
  nickname: string;
  side: string | null;
  level: number;
  online: boolean;
  inRaid: boolean;
  /** The game is open or was a moment ago, so nothing can be changed from here */
  playing: boolean;
  /** Its stash cannot change now: in raid, or the game is open without the mod that keeps it up to date */
  blocked: boolean;
};

/** What a player has done so far, for the leaderboard */
export type PlayerStats = Omit<GameProfile, "blocked"> & {
  /** Has an account on the site */
  linked: boolean;
  experience: number;
  prestige: number;
  /** When the character was made, in seconds */
  registered: number;
  playSeconds: number;
  raids: number;
  survived: number;
  deaths: number;
  kills: number;
  pmcKills: number;
  bossKills: number;
  headshots: number;
  shots: number;
  hits: number;
  /** In metres, like the distance */
  longestShot: number;
  killStreak: number;
  distance: number;
  quests: number;
  achievements: number;
  fleaRating: number;
  /** Everything owned, at handbook prices in roubles */
  wealth: number;
};

export type StashItem = {
  id: string;
  tpl: string;
  parent: string;
  slot: string | null;
  x: number | null;
  y: number | null;
  rotated: boolean;
  /** Size before rotation, attachments included. Only for items placed in a grid. */
  w: number | null;
  h: number | null;
  count: number;
  fir: boolean;
  /** Pinned or locked in the game */
  fixed: boolean;
  condition: Condition;
};

export type Stash = {
  stashId: string;
  width: number;
  height: number;
  /** Spendable amount of each currency, by template. What the character carries counts too. */
  money: Record<string, number>;
  items: StashItem[];
};

export type OfferKind = "trader" | "player" | "bot";

export type Offer = {
  id: string;
  tpl: string;
  kind: OfferKind;
  sellerId: string;
  seller: string | null;
  rating: number | null;
  quantity: number;
  unlimited: boolean;
  pack: boolean;
  priceRub: number;
  cost: { tpl: string; count: number }[];
  endTime: number;
  loyalty: number;
  parts: number;
  condition: Condition;
};

export type CatalogItem = {
  id: string;
  name: string;
  shortName: string;
  category: string | null;
  price: number;
  color: string;
  /** How many fit in one stack */
  stack: number;
  /** Level needed to trade it with players and bots, -1 when it cannot be traded */
  fleaLevel: number;
  /** Id the picture is filed under: weapons use their default build */
  picture: string;
  grids: { name: string; w: number; h: number }[];
};

export type Category = { id: string; parent: string | null; name: string };
export type Catalog = { items: CatalogItem[]; categories: Category[] };

export type FleaSort = "price-asc" | "price-desc" | "ending";
export type FleaPage = { offers: Offer[]; total: number; page: number; pageSize: number };

export type Me = { username: string; profile: GameProfile | null; linkedProfileId: string | null; sptOnline: boolean };
export type LinkableProfile = GameProfile & { linked: boolean };

/** Changes to the stash and the market, with what each one needs */
export type Actions = {
  buy: { offerId: string; count: number };
  sell: { itemId: string; traderId: string; price: number };
  list: { itemId: string; price: number; fee: number; playersOnly: boolean };
  unlist: { offerId: string };
  /** Without x and y the first free place is used */
  move: { itemId: string; parentId: string; slot?: string; x?: number; y?: number; rotated: boolean };
  merge: { itemId: string; withId: string };
  split: { itemId: string; count: number };
  /** Take the items of a message, or of all of them. What does not fit stays there. */
  collect: { messageId: string | null };
  power: { on: boolean };
  /** Start a production, or send the scavs out */
  craft: { recipeId: string };
  /** Take what a production has made */
  harvest: { recipeId: string };
  /** Install fuel, filters or graphics cards in the free slots */
  fill: { area: number; itemIds: string[] };
  empty: { area: number; slot: number };
  upgrade: { area: number };
  finish: { area: number };
};

export type Quote = {
  traders: { id: string; name: string; currency: string; price: number }[];
  flea: { problem: string | null; detail: number | null; fee: number | null };
};

/** Left counts the items of the mail that found no place */
export type ActionResult = { ok: true; left?: number };

/** What can be built and made, the same for everybody */
export type HideoutPlan = {
  areas: { type: number; name: string; maxLevel: number; needsFuel: boolean; descriptions: string[]; supplies: string[] }[];
  recipes: HideoutRecipe[];
};

type Range = { min: number; max: number };
export type HideoutRecipe = {
  id: string;
  area: number;
  kind: "craft" | "scav" | "continuous";
  /** Level of the area it needs */
  level: number;
  time: number;
  /** Null when what comes out is left to chance */
  tpl: string | null;
  count: number;
  needsPower: boolean;
  onlyInGame: boolean;
  needs: { tpl: string; count: number; tool: boolean; assembled: boolean }[];
  loot: { common: Range; rare: Range; superrare: Range } | null;
};

export type HideoutNeed = { kind: "area" | "item" | "skill" | "trader" | "other"; id: string; name: string; count: number; have: number; fir: boolean };
export type HideoutArea = {
  type: number;
  level: number;
  building: boolean;
  /** When the works end, in seconds */
  ends: number;
  slots: { index: number; item: { tpl: string; left: number; max: number } | null }[];
  /** Null at the last level */
  upgrade: { time: number; needs: HideoutNeed[] } | null;
};

export type HideoutRun = {
  recipeId: string;
  area: number;
  kind: HideoutRecipe["kind"] | "circle";
  total: number;
  progress: number;
  /** Progress made each second: less than one without power, zero when it is stopped */
  speed: number;
  ready: boolean;
  /** Pieces made so far and how many fit, for what goes on by itself */
  stored: number | null;
  limit: number | null;
};

/** The hideout of a player. Amounts and progress are those of age seconds before it was read. */
export type HideoutState = {
  now: number;
  age: number;
  /** Rate is the fuel burnt each second */
  power: { installed: boolean; on: boolean; fuel: number; rate: number; slowSpeed: number };
  areas: HideoutArea[];
  /** What is in the stash and can go in a slot */
  supply: { id: string; tpl: string; area: number; left: number; max: number }[];
  owned: Record<string, number>;
  /** Seconds each recipe takes this player */
  times: Record<string, number>;
  /** Recipes still to be unlocked */
  closed: string[];
  running: HideoutRun[];
};

export type Mail = {
  id: string;
  sender: string | null;
  text: string;
  time: number;
  /** Zero when it never expires */
  expires: number;
  items: { tpl: string; count: number }[];
};

export const TRADE_LIMITS = { items: 20, money: 50_000_000, note: 200, open: 20 };

export type TradeWish = { tpl: string; count: number };
export type TradedItem = {
  id: string;
  tpl: string;
  count: number;
  fir: boolean;
  condition: Condition;
  parts: { tpl: string; count: number }[];
};

/** Something offered from one player to another. With nothing asked back it is a gift, and is done at once. */
export type Trade = {
  id: string;
  fromId: string;
  fromName: string;
  toId: string;
  toName: string;
  giveItems: TradedItem[];
  giveMoney: number;
  wantItems: TradeWish[];
  wantMoney: number;
  /** What the other player chose to hand over */
  received: TradedItem[] | null;
  note: string;
  status: "pending" | "done" | "declined" | "cancelled";
  /** Its outcome has not been seen yet */
  isNew: boolean;
  createdAt: number;
  closedAt: number | null;
};

export type TradePlayer = { id: string; nickname: string; level: number; onSite: boolean };
export type TradePage = { trades: Trade[]; players: TradePlayer[] };

/** What a page can do with trades, apart from reading them */
export type TradeActions = {
  propose: {
    to: string;
    items: { id: string; count: number }[];
    money: number;
    want: { items: TradeWish[]; money: number };
    note: string;
  };
  accept: { id: string; items: { id: string; count: number }[] };
  decline: { id: string };
  cancel: { id: string };
  seen: Record<string, never>;
};

/** Where a player is, in metres of the game world. Heading is in degrees, 0 towards z. */
export type RaidPosition = {
  location: string;
  x: number;
  y: number;
  z: number;
  heading: number;
  /** False where a view from above is no use, as inside a building */
  drawable: boolean;
  /** From 0 to 1 while their game is drawing the map */
  progress: number | null;
  /** Missing when their game has an older mod */
  exits?: RaidExit[] | null;
};

/** Not ready when it asks for something first, or has to be switched on */
export type RaidExit = { name: string; x: number; y: number; z: number; ready: boolean };

/** The part of the world a picture covers. North is at the top. */
export type RaidMap = {
  name: string;
  /** Size of the picture, or of one floor in it */
  width: number;
  height: number;
  minX: number;
  minZ: number;
  sizeX: number;
  sizeZ: number;
  /** Quarter turns from the axes of the world to north at the top */
  turn: number;
  /** Heights between a floor and the next. The picture holds the floors one under the other, from the lowest. */
  changes: number[] | null;
  /** When it was drawn, to tell a new picture from an old one */
  savedAt: number;
};
export type Raid = { position: RaidPosition | null; map: RaidMap | null };

/** The game getting ready for a raid. Times are in seconds. */
export type Loading = {
  phase: "loading" | "countdown" | "raid";
  location: string;
  /** Name the game gives to what it is doing */
  stage: string | null;
  /** Of that stage only, from 0 to 1 */
  progress: number | null;
  elapsed: number;
  /** Null until a first loading has been timed */
  remaining: number | null;
};

/** Some news say all there is to know, so nothing has to be read again */
export type LiveNews = { loading: Loading | null };
export type LiveEvent = "profiles" | "stash" | "flea" | "mail" | "trades" | "spt";

/** Of the page, and of the messages sent in game */
export type Language = "en" | "it";
export const LANGUAGE_HEADER = "x-tarkompanion-language";
