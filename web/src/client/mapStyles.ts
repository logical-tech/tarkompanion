import { useRef, useState } from "react";
import { t } from "./lang.ts";

/** Colours of a map. The first list goes with what one walks on, in the order of Footing in client/Map/LevelScan.cs. */
type Style = {
  ground: string[];
  roof: string;
  thing: string;
  wall: string;
  leaves: string;
  line: string;
  contour: string;
  /** Where the game has no ground at all */
  unseen: string;
  /** Colours from the lowest ground to the highest, instead of those of the ground */
  ramp?: [string, string, string, string];
  /** How much of the colour of a roof covers what it is made of */
  roofing: number;
};

export const styleNames = ["tarkov", "vivid", "natural", "heights", "contrast", "oled"] as const;
export type StyleName = (typeof styleNames)[number];

export const styleLabels: Record<StyleName, string> = {
  tarkov: "Tarkov",
  vivid: t("Vivace", "Vivid"),
  natural: t("Naturale", "Natural"),
  heights: t("Altezze", "Heights"),
  contrast: t("Contrasto", "Contrast"),
  oled: "OLED",
};

//                nothing    grass      soil       road       paving     gravel     wood       metal      glass      water      snow       rubbish    other      rock
export const styles: Record<StyleName, Style> = {
  tarkov: {
    ground: ["#0e1313", "#54623a", "#705e40", "#42444a", "#807e74", "#78725f", "#8a6c48", "#68707a", "#6c868a", "#2c5872", "#bcc2c4", "#6a6254", "#78766c", "#6b6a66"],
    roof: "#c4ba9c", thing: "#a89e80", wall: "#d4caac", leaves: "#34522c", line: "#10110e", contour: "#cec496", unseen: "#282f24", roofing: 0.6,
  },
  vivid: {
    ground: ["#0e1313", "#6f9a3f", "#b0813f", "#474c58", "#a3a294", "#b39d69", "#b57b40", "#6c8296", "#69a9b5", "#1f7fb8", "#e4ecf0", "#8f7a58", "#96927f", "#8b8794"],
    roof: "#e0a878", thing: "#d9b56c", wall: "#f3dfb0", leaves: "#2f7a35", line: "#14120e", contour: "#fff0b0", unseen: "#2b3a26", roofing: 0.7,
  },
  natural: {
    ground: ["#0e1313", "#4b5630", "#6b563b", "#54534f", "#8b877c", "#837a66", "#6f5438", "#7c8084", "#6f8388", "#2b4b52", "#dfe3e3", "#5f574a", "#7a766b", "#7d7a72"],
    roof: "#8f8478", thing: "#77705f", wall: "#c9c2b2", leaves: "#2f4224", line: "#1a1a16", contour: "#a9a27e", unseen: "#262b20", roofing: 0.45,
  },
  heights: {
    ground: ["#0e1313", "#6f7f62", "#7f765f", "#3b3d42", "#86857c", "#807b6c", "#83705a", "#6f767c", "#74878a", "#2a5a80", "#c8cdd0", "#736c5f", "#7d7b72", "#74726f"],
    roof: "#e9e5da", thing: "#c9c4b6", wall: "#efe9da", leaves: "#46603f", line: "#121310", contour: "#1c2018", unseen: "#22281f", roofing: 0.85,
    ramp: ["#2f6b57", "#8fa055", "#c98f45", "#a8462f"],
  },
  contrast: {
    ground: ["#0b0d0f", "#2b3329", "#38332a", "#8d9096", "#565a5c", "#48473f", "#5f4d38", "#5d666e", "#5f7a80", "#174a78", "#aab2b6", "#46423a", "#4e4f4b", "#5b5764"],
    roof: "#f4efe0", thing: "#d8b968", wall: "#fbf6e6", leaves: "#1f3a24", line: "#000000", contour: "#6c7466", unseen: "#171b17", roofing: 0.9,
  },
  oled: {
    ground: ["#000000", "#1c2516", "#2a2116", "#44474d", "#33332f", "#2d2a23", "#3a2e1f", "#32373c", "#33464c", "#0f3147", "#686d70", "#2d2922", "#31302b", "#3a393c"],
    roof: "#8f8771", thing: "#6a6350", wall: "#aea58b", leaves: "#17361c", line: "#000000", contour: "#57533f", unseen: "#050604", roofing: 0.8,
  },
};

export const tints = ["roof", "road", "rock", "water"] as const;
export type Tint = (typeof tints)[number];
export const tintLabels: Record<Tint, string> = { roof: t("Tetti", "Roofs"), road: t("Strade", "Roads"), rock: t("Rocce", "Rocks"), water: t("Acqua", "Water") };
const places = { road: 3, water: 9, rock: 13 };
export const colorOf = (style: StyleName, tint: Tint) => (tint === "roof" ? styles[style].roof : styles[style].ground[places[tint]]!);

/** How the map looks on this screen */
export type Look = {
  style: StyleName;
  shadows: boolean;
  /** Percent */
  shadowDepth: number;
  /** Where the sun is, in degrees from north going right, and how high */
  sunFrom: number;
  sunHeight: number;
  relief: boolean;
  reliefDepth: number;
  trees: boolean;
  contours: boolean;
  edges: boolean;
  waterDepth: boolean;
  /** Small spots on grass, earth and roads */
  grain: boolean;
  /** Heights when the map stands up, a hundred is as they are */
  tall: number;
  /** Percent, a hundred is as they are */
  brightness: number;
  saturation: number;
  /** Chosen by hand instead of those of the style */
  tints: Partial<Record<Tint, string>>;
};

export const ranges = {
  shadowDepth: [10, 90],
  sunFrom: [0, 345],
  sunHeight: [15, 75],
  reliefDepth: [20, 200],
  tall: [50, 300],
  brightness: [50, 170],
  saturation: [0, 200],
} as const;

export const getUsual = (): Look => ({
  style: document.documentElement.dataset.theme === "oled" ? "oled" : "tarkov",
  shadows: true,
  shadowDepth: 45,
  sunFrom: 315,
  sunHeight: 45,
  relief: true,
  reliefDepth: 100,
  trees: true,
  contours: true,
  edges: true,
  waterDepth: true,
  grain: true,
  tall: 100,
  brightness: 100,
  saturation: 100,
  tints: {},
});

const key = "map-look";

/** What was saved may be of another version, or written by hand */
export function readLook(saved: unknown): Partial<Look> {
  if (typeof saved !== "object" || saved === null) return {};
  const usual = getUsual();
  const found: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(saved)) {
    if (name === "style" && styleNames.includes(value as StyleName)) found[name] = value;
    else if (name in ranges && Number.isFinite(value)) {
      const [least, most] = ranges[name as keyof typeof ranges];
      found[name] = Math.min(most, Math.max(least, value as number));
    } else if (name === "tints" && typeof value === "object" && value !== null)
      found[name] = Object.fromEntries(Object.entries(value).filter(([tint, color]) => tints.includes(tint as Tint) && /^#[0-9a-f]{6}$/i.test(String(color))));
    else if (typeof value === "boolean" && typeof usual[name as keyof Look] === "boolean") found[name] = value;
  }
  return found as Partial<Look>;
}

/** Only what was changed is kept, so the rest follows the theme. It stays in this browser, so each screen can have its own. */
export function useLook() {
  const [changed, setChanged] = useState<Partial<Look>>(() => {
    try {
      return readLook(JSON.parse(localStorage.getItem(key) ?? "{}"));
    } catch {
      return {};
    }
  });
  /** Two changes may come before the page is drawn again */
  const latest = useRef(changed);
  const save = (next: Partial<Look>) => {
    latest.current = next;
    setChanged(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Private browsing: it lasts until the page is closed
    }
  };
  return {
    look: { ...getUsual(), ...changed } as Look,
    isChanged: Object.keys(changed).length > 0,
    change: (part: Partial<Look>) => save({ ...latest.current, ...part }),
    reset: () => save({}),
  };
}
