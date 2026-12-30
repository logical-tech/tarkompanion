import { t } from "./lang.ts";

const names: Record<string, string> = {
  bigmap: "Customs",
  woods: "Woods",
  shoreline: "Shoreline",
  interchange: "Interchange",
  rezervbase: "Reserve",
  lighthouse: "Lighthouse",
  tarkovstreets: "Streets of Tarkov",
  sandbox: "Ground Zero",
  sandbox_high: "Ground Zero",
  sandbox_start: "Ground Zero",
  terminal: "Terminal",
  factory4_day: "Factory",
  factory4_night: "Factory",
  factory4: "Factory",
  factory_event: t("Factory (evento)", "Factory (event)"),
  laboratory_dark: "The Lab",
  laboratory_event: t("The Lab (evento)", "The Lab (event)"),
  laboratory: "The Lab",
  labyrinth: "The Labyrinth",
  icebreaker: "Icebreaker",
};
/** From the lowest. Where there is a building in the open, what is around it comes first. */
export const floorNames: Record<string, string[]> = {
  interchange: [t("Esterno", "Outside"), "Garage", t("Piano terra", "Ground floor"), t("1° piano", "Upper floor")],
  sandbox: [t("Sotterranei", "Underground"), t("Strade", "Streets")],
  factory4: [t("Tunnel", "Tunnels"), t("Terra", "Ground floor"), t("1° piano", "Upper floor 1"), t("2° piano", "Upper floor 2")],
  factory_event: [t("Tunnel", "Tunnels"), t("Terra", "Ground floor"), t("1° piano", "Upper floor 1"), t("2° piano", "Upper floor 2")],
  laboratory: [t("Tecnico", "Technical"), t("Terra", "Ground floor"), t("1° piano", "Upper floor 1")],
  laboratory_event: [t("Tecnico", "Technical"), t("Terra", "Ground floor"), t("1° piano", "Upper floor 1")],
};
export const nameOf = (location: string) => names[location.toLowerCase()] ?? location;
