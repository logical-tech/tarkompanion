export type Condition = { now: number | null; max: number | null } | null;

/** Switching is just opened or just closed. Busy has the mod but is not listening right now, apart has never been heard. */
export type GameState = "closed" | "ready" | "raid" | "loading" | "switching" | "busy" | "apart";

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
  /** Missing when the server has an older mod */
  state?: GameState;
};

/** What a player has done so far, for the leaderboard */
export type PlayerStats = Omit<GameProfile, "blocked" | "state"> & {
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
  /** Size before rotation, attachments included */
  w: number | null;
  h: number | null;
  count: number;
  fir: boolean;
  /** Pinned or locked in the game */
  fixed: boolean;
  condition: Condition;
  /** Name of its picture with the parts that are on it, when the game has drawn one */
  look?: string | null;
};

export type Stash = {
  stashId: string;
  width: number;
  height: number;
  /** Spendable amount of each currency, by template. What the character carries counts too. */
  money: Record<string, number>;
  items: StashItem[];
  equipmentId: string;
  /** What the character wears and carries, with everything in it */
  worn: StashItem[];
};

/** A slot an item can go in now. Taken when something has to come out first. */
export type Fit = { parent: string; slot: string; taken: boolean };
/** Something owned that is made for a slot, and why it cannot go there now */
export type MountOption = { id: string; problem: string | null };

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
  /** Built in slots, like soft armour, cannot be changed */
  slots: { name: string; required: boolean; builtIn: boolean }[];
  /** Armour class, 0 for what is not armour */
  armor: number;
  /** How many rounds a magazine or an ammo pack holds */
  rounds: number;
  isPack: boolean;
  /** Of a weapon that fires, null for everything else */
  caliber: string | null;
  /** A case with something unknown in it, which opens only once */
  isSealed: boolean;
};

export type Category = { id: string; parent: string | null; name: string };
export type Catalog = { items: CatalogItem[]; categories: Category[] };

/** What the installed game says about a round */
export type Round = {
  id: string;
  /** As in the game files, see nameOfCaliber */
  caliber: string;
  /** Of each pellet */
  damage: number;
  pellets: number;
  penetration: number;
  /** How much it wears armour, in percent of its penetration */
  armorDamage: number;
  fragmentation: number;
  /** Metres each second */
  speed: number;
  /** Changes to the weapon, in percent */
  recoil: number;
  accuracy: number;
  lightBleed: number;
  heavyBleed: number;
  tracer: boolean;
  /** Its harm is in the blast, so the other numbers say little */
  explosive: boolean;
};
/** A typical armour of a class: the median of those in the game */
export type Plate = { class: number; isPlate: boolean; durability: number; destructibility: number; blunt: number };
export type AmmoTable = { rounds: Round[]; plates: Plate[] };

/** Something a player has to put together now. Have is already shared out, so nothing counts for two needs. */
export type ItemNeed = {
  id: string;
  kind: "quest" | "hideout";
  /** Name of the quest or of the area */
  source: string;
  action: "handover" | "leave" | "find" | "upgrade";
  /** Any of these will do */
  tpls: string[];
  count: number;
  have: number;
  fir: boolean;
  /** Of the area, once it is built */
  level: number | null;
  trader: string | null;
  /** The area waits for something else first */
  locked: boolean;
  /** Exists only for its quest: nobody sells it */
  questItem: boolean;
};

export type QuestState = "available" | "waiting" | "active" | "ready" | "done" | "failed";
type QuestHead = {
  id: string;
  name: string;
  trader: string;
  /** The set it belongs to when it is renewed with time: Daily, Weekly or Daily_Savage */
  group: string | null;
  /** When its set is renewed, in seconds. Zero for the others. */
  ends: number;
  type: string;
  location: string | null;
  state: QuestState;
  /** When a waiting one can be accepted, in seconds */
  until: number;
  /** Goes on through a dialogue, so nothing can be done from here */
  onlyInGame: boolean;
  canRestart: boolean;
};
export type QuestRow = QuestHead & {
  /** Completing it gives up other quests */
  exclusive: boolean;
  steps: number;
  done: number;
  /** Something owned can be handed over */
  canGive: boolean;
};
export type QuestTrader = { id: string; name: string; level: number; standing: number; onlyInRaid: boolean };
export type QuestList = { now: number; traders: QuestTrader[]; quests: QuestRow[] };

/** Something owned that an objective takes. Parts are those mounted on it. */
export type QuestItem = { id: string; tpl: string; count: number; fir: boolean; parts: number; durability: number | null };
export type QuestStep = {
  id: string;
  /** As the game names it */
  kind: string;
  text: string | null;
  tpls: string[];
  wanted: number;
  now: number;
  done: boolean;
  optional: boolean;
  fir: boolean;
  minDurability: number;
  dogtagLevel: number;
  canGive: boolean;
  gifts: QuestItem[];
};
export type QuestReward = {
  kind: "experience" | "standing" | "item" | "offer" | "recipe" | "skill" | "achievement" | "look" | "trader" | "location" | "stash" | "pockets";
  name: string | null;
  value: number;
  tpl: string | null;
  level: number;
  trader: string | null;
  area: number | null;
  fir: boolean;
  /** The game keeps it secret too */
  unknown: boolean;
};
export type Quest = QuestHead & {
  typeName: string | null;
  picture: string;
  description: string;
  /** What the trader says once it is over */
  ending: string | null;
  objectives: QuestStep[];
  /** How many steps show up later */
  hidden: number;
  /** What makes it fail */
  fails: string[];
  /** Quests that fail when this one is completed */
  closes: string[];
  /** Given when it is accepted */
  start: QuestReward[];
  rewards: QuestReward[];
  /** What it takes to have another one in its place */
  change: { free: boolean; left: number; cost: { tpl: string; count: number }[]; standing: number } | null;
};

export type FleaSort = "price-asc" | "price-desc" | "ending";
export type FleaPage = { offers: Offer[]; total: number; page: number; pageSize: number };
/** Best is the closest to the text that was searched */
export type FleaItemSort = "best" | "name" | "offers" | "price-asc" | "price-desc";
/** An item on sale. Lowest is the cheapest offer for money, or the cheapest barter when there is nothing else. */
export type FleaItem = { tpl: string; offers: number; lowest: Offer; hasBarter: boolean };
/** Counts are the items of each category, without what is inside its children, whatever category is being looked at */
export type FleaItems = { items: FleaItem[]; total: number; page: number; pageSize: number; counts: Record<string, number> };

/** A profile of SPT, also one just made in the launcher, which has no character yet. Name is the one of the launcher. */
export type RosterProfile = { id: string; name: string; nickname: string | null; level: number | null; edition: string; skipsIntro: boolean; hasCharacter: boolean; /** Made in the last hour */ isNew: boolean };
/** One of an account. Null when it is no longer on the server, or the server is off. */
export type OwnProfile = { id: string; game: RosterProfile | null };
/** The linked profile is the one in use. Awaited is the same, as long as the game has not made its character. */
export type Me = { username: string; isAdmin: boolean; profile: GameProfile | null; linkedProfileId: string | null; profiles: OwnProfile[]; sptOnline: boolean; awaited: RosterProfile | null; /** Of the site: a page left open since the one before has to load again */ version: string; /** For the administrator: an update waits for a word */ hasUpdateNews: boolean };
/** Email only for the administrator, since the others sign in by name */
export type AdminUser = { id: string; name: string; email: string | null; isAdmin: boolean; createdAt: number; /** Where it is signed in */ devices: number; profileIds: string[] };
/** Profiles is null while the SPT server is off */
export type AdminData = { users: AdminUser[]; profiles: RosterProfile[] | null };
/** Never asks GitHub, only tells about a new version, or also puts it in place */
export type UpdateMode = "never" | "tell" | "install";
export type UpdateState = {
  current: string;
  /** Null until the administrator has chosen */
  mode: UpdateMode | null;
  checkedAt: number | null;
  /** Only when newer. By hand when it runs from the source, has no list of its files, or is for another SPT. */
  latest: { version: string; size: number; notes: string; byHand: "source" | "files" | "spt" | null } | null;
  /** Downloaded, waiting for the SPT server to close */
  ready: string | null;
  /** The last one put in place from here, while it is the one in use */
  installed: { version: string; at: number } | null;
  work: "check" | "download" | null;
  progress: number;
  problem: "check" | "download" | "install" | null;
};
export type LinkableProfile = GameProfile & { linked: boolean };

/** Changes to the stash and the market, with what each one needs */
/** How far a player is in the story. Quests are the numbers SPT gives to their state: 2 going on, 4 done, 5 failed. */
export type StoryProgress = { quests: Record<string, number>; others: string[]; variables: Record<string, number>; endings: string[]; achievements: string[] };

export type KitStyle = "recoil" | "balanced" | "cheap";
/** Only things as good as new, or worn ones that are still good too */
export type KitState = "new" | "used";
/** The kind of sight, or the id of one */
export type KitAim = "auto" | "close" | "long" | (string & {});
/** With a suppressor, without, or whichever is better */
export type KitQuiet = "any" | "yes" | "no";
/** Without a seller it comes with the item it is on. The price is in roubles, for all of the count. The state is out of 100. */
export type KitPart = { tpl: string; count: number; price: number; seller: string | null; state: number };
/** Costs are by currency, the total is in roubles. The mark changes when any piece does. */
type KitBill = { costs: Record<string, number>; total: number; mark: string };
/** The best build of a weapon with what can be bought now */
export type KitWeapon = KitBill & {
  id: string;
  style: KitStyle;
  kind: string;
  caliber: string | null;
  recoil: number;
  ergonomics: number;
  stockRecoil: number;
  stockErgonomics: number;
  /** Shots a minute. For what fires one shot at a time it is only an estimate of how fast one can pull. */
  rate: number;
  /** Name of the picture of the build, when the game has drawn it */
  look?: string | null;
  /** Whether spare magazines are of use, and how many can be had in all */
  canSwap?: boolean;
  mostMagazines?: number;
  /** As in the game files. This and the next ones come from version 0.17.0 of the mod on. */
  modes?: string[];
  isBolt?: boolean;
  recoilBack?: number;
  /** Kilograms, without rounds */
  weight?: number;
  /** Metres each second, with the round it comes with */
  speed?: number;
  /** Metres */
  range?: number;
  capacity: number;
  spares: number;
  sight: string | null;
  tactical: string | null;
  isQuiet: boolean;
  magazine: string | null;
  round: KitPart | null;
  base: KitPart;
  parts: KitPart[];
};
export type KitPiece = { slot: string; class: number; base: KitPart; parts: KitPart[] };
/** Grids are width and height. Ergonomics, speed and turning are what it takes away, in percent, so below zero. */
export type KitBackpack = KitBill & { base: KitPart; grids: [number, number][]; /** Takes only medical things */ isLimited: boolean; weight: number; ergonomics: number; speed: number; turning: number };
/** The bill is without the backpack. Before version 0.18.0 of the mod that is one of the pieces. */
export type KitSet = KitBill & { key: "max" | "light" | "long" | "cheap"; pieces: KitPiece[]; backpack?: KitBackpack | null; supplies: KitPart[] };
/** A sight that fits. Special ones are for the night or for heat. */
export type KitSight = { tpl: string; kind: "close" | "long" | "special"; zoom: number; price: number };
/** A magazine that fits. Loading is how much longer it takes to fill, in percent. */
export type KitMagazine = { tpl: string; capacity: number; ergonomics: number; loading: number; jam: number; price: number };
/** Worn tells how many of its magazines still go in the rig worn now */
export type KitDetail = { /** Name of the picture of the build that the game is about to draw */ drawing?: string | null; weapon: KitWeapon | null; sights: KitSight[]; magazines?: KitMagazine[]; worn?: { held: number | null } | null };
/** A set whose rig holds the spare magazines, and how many it does */
export type KitSetRoom = { set: KitSet | null; held: number };
export type Kits = { notSold: number; weapons: KitWeapon[]; sets: KitSet[]; backpacks?: KitBackpack[] };

export type Actions = {
  /** Buy a build, a set of gear or both. Worn at once, or left in the stash. */
  kit: { weapon?: string; style?: KitStyle; weaponMark?: string; set?: string; setMark?: string; equip: boolean; total: number; used: boolean; sight?: KitAim; quiet?: KitQuiet; /** Its id, or "auto" for the one of the set */ backpack?: string; backpackMark?: string; magazine?: string; /** In all, with the one in the weapon */ magazines?: number; /** Where the spare ones go */ inRig?: boolean; inBackpack?: boolean };
  buy: { offerId: string; count: number };
  sell: { itemId: string; traderId: string; price: number };
  list: { itemId: string; price: number; fee: number; playersOnly: boolean };
  unlist: { offerId: string };
  /** Without x and y the first free place is used */
  move: { itemId: string; parentId: string; slot?: string; x?: number; y?: number; rotated: boolean };
  merge: { itemId: string; withId: string };
  split: { itemId: string; count: number };
  /** Put an item in a slot of the character or of another item. What is replaced goes to the stash. */
  mount: { itemId: string; parentId: string; slot: string; replace: boolean };
  /** Loose rounds into a magazine, and all of them out again */
  load: { itemId: string; intoId: string };
  unload: { itemId: string };
  unseal: { itemId: string };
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
  questaccept: { questId: string };
  questhandover: { questId: string; objectiveId: string; items: { id: string; count: number }[] };
  questcomplete: { questId: string };
  questacceptall: { questIds: string[] };
  questcompleteall: { questIds: string[] };
  /** Another daily or weekly quest instead of this one */
  questreplace: { questId: string };
};

export type Quote = {
  traders: { id: string; name: string; currency: string; price: number }[];
  flea: { problem: string | null; detail: number | null; fee: number | null };
};

/** Left counts the items of the mail that found no place */
export type ActionResult = { ok: true; left?: number; done?: number };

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
  /** Missing for the same reason */
  crowd?: RaidGroup[] | null;
  /** The people in the same raid, never bots. Missing for the same reason. */
  mates?: RaidMate[] | null;
};

export type BodyPart = "Head" | "Chest" | "Stomach" | "LeftArm" | "RightArm" | "LeftLeg" | "RightLeg";
/** Rate is above zero while it grows */
export type VitalGauge = { now: number; max: number; rate: number };
/** Kind is the name in the game files, name the one in the language of the game. Left is in seconds, null when it does not end by itself. */
export type VitalEffect = { kind: string; name: string; part: string; left: number | null };
/** One thing a stimulator does, as the game writes it */
export type VitalBuff = { text: string; good: boolean; left: number | null };
/** Without max it is used up at once. Usable is false when it would do nothing now. */
export type VitalMed = { id: string; tpl: string; kind: "med" | "stim" | "food"; now: number | null; max: number | null; count: number; slot: string; usable: boolean };
export type VitalWeapon = { id: string; tpl: string; now: number; max: number; chambered: number; ammo: string | null; slot: string; inHands: boolean };
/** A spare one. Fits is about the weapon in hands, null when there is none. */
export type VitalMagazine = { id: string; tpl: string; now: number; max: number; ammo: string | null; slot: string; fits: boolean | null };
/** How the player in the raid is and what they have at hand. Using is what they are using on themselves now. */
export type RaidVitals = {
  parts: { part: BodyPart; now: number; max: number; broken: boolean }[];
  energy: VitalGauge | null;
  hydration: VitalGauge | null;
  effects: VitalEffect[];
  buffs: VitalBuff[];
  meds: VitalMed[];
  weapons: VitalWeapon[];
  magazines: VitalMagazine[];
  using: string | null;
};

export type RaidMate = { id: string; name: string; x: number; y: number; z: number; heading: number };

/** Something still to do for a quest, and where in this raid. The steps of the story have no quest name, and some no text. */
export type QuestObjective = {
  id: string;
  quest: string | null;
  text: string | null;
  /** A quest item to pick up, otherwise a place to reach */
  isItem: boolean;
  /** False when it can be done anywhere on the map */
  hasPlace: boolean;
  points: { x: number; y: number; z: number }[];
};

/** Map is null while the database is still being read, or when there is nothing to tell its shape from */
export type AtlasEntry = { name: string; map: RaidMap | null; quests: number };
/** Every map there is. Not complete while the server is still reading them, so counts may grow. */
export type AtlasList = { complete: boolean; places: AtlasEntry[] };
/** A map as it is known outside a raid */
export type AtlasPlace = {
  name: string;
  map: RaidMap | null;
  complete: boolean;
  /** A game has been there and told where exits and places of the quests are */
  explored: boolean;
  exits: RaidExit[];
  objectives: QuestObjective[];
  /** To do here, but nobody knows where */
  placeless: QuestObjective[];
  /** Every objective still to do on any map */
  open: string[];
};

/** A place to go to. Coordinates are always the exact ones, even when the page shows only a rough area. */
export type PlanStop = {
  /** The same place always has the same one, so it is never in a plan twice */
  id: string;
  kind: "quest" | "exit" | "point";
  name: string;
  text: string;
  x: number;
  y: number;
  z: number;
  floor: number;
  objectives: string[];
};
export const PLAN_LIMIT = 60;

/** Not ready when it asks for something first, or has to be switched on */
export type RaidExit = { name: string; x: number; y: number; z: number; ready: boolean };

/** Who is in the raid: how many are alive, and how many there have been. Role is "human", "pmc" or the one the game gives to a bot. */
export type RaidGroup = { role: string; alive: number; seen: number };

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
  /** When it was drawn, to tell a new picture from an old one. Zero for a sketch, which has no picture. */
  savedAt: number;
  /** From MEASURED on it is what the game has measured, painted by the page. Before it was a picture. */
  version: number;
  /** Size of the same area in finer pixels, cut in parts. Done of the total are there. */
  detailWidth: number;
  detailHeight: number;
  done: number;
  total: number;
  /** Of the parts with pixels half as large */
  fineDone?: number;
  fineTotal?: number;
  /** Room it takes on the disk of the server */
  bytes?: number;
  /**
   *  A building in the open: floor 0 is the level around it, and its own floors come after, from the lowest. Changes are the
   *  heights between these. Areas are its parts, as least x and z, greatest x and z, and how many floors there are. The first
   *  one a place is in counts.
   */
  inside?: { changes: number[]; areas: number[][] } | null;
};
export const MEASURED = 6;
/** A signal that shines in the game of everybody in the raid. Left is in seconds. */
export type RaidFlare = { id: string; name: string; x: number; z: number; floor: number; left: number };
/** Place is the name of the map in the atlas */
export type Raid = { position: RaidPosition | null; place: string | null; map: RaidMap | null; flares: RaidFlare[] };

/** An account that stays signed in on this browser. The token is what chooses it. */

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
export type LiveEvent = "profiles" | "stash" | "flea" | "mail" | "trades" | "plans" | "spt";

/** Of the page, and of the messages sent in game */
export type Language = "en" | "it";
export const LANGUAGE_HEADER = "x-tarkompanion-language";

/** Before the heights of the land behind the sign in page. Metres, and places from its middle. */
export type ReliefHead = { place: string; columns: number; rows: number; metres: number; /** Metres for each step of a height */ step: number; /** Up to three worth looking at */ spots: [x: number, z: number][] };
