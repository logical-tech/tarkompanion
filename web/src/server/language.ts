import { type Language, LANGUAGE_HEADER } from "../shared/types.ts";
import { config } from "./config.ts";

const isLanguage = (value: unknown): value is Language => value === "en" || value === "it";
const ofThisPc = Intl.DateTimeFormat().resolvedOptions().locale.startsWith("it") ? "it" : "en";
/** For who has not opened the page since the start */
const usual: Language = isLanguage(config.language) ? config.language : ofThisPc;

const readers = new Map<string, Language>();

/** The language of the page that asks, remembered for the messages to its player */
export function readLanguage(request: Request, profileId: string | null): Language {
  const asked = request.headers.get(LANGUAGE_HEADER);
  if (!isLanguage(asked)) return (profileId && readers.get(profileId)) || usual;
  if (profileId) readers.set(profileId, asked);
  return asked;
}

/** A text for a player, in the language they use the page in */
export const textFor = (profileId: string, italian: string, english: string) =>
  (readers.get(profileId) ?? usual) === "it" ? italian : english;
