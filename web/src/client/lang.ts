import type { Language } from "../shared/types.ts";

function choose(): Language {
  try {
    const saved = localStorage.getItem("language");
    if (saved === "it" || saved === "en") return saved;
  } catch {}
  return navigator.language.toLowerCase().startsWith("it") ? "it" : "en";
}

/** Fixed while the page is open: choosing the other one loads the page again */
export const language = choose();
export const locale = language === "it" ? "it-IT" : "en-GB";
document.documentElement.lang = language;

export const languages: { value: Language; label: string }[] = [
  { value: "en", label: "English" },
  { value: "it", label: "Italiano" },
];

export function setLanguage(next: Language) {
  if (next === language) return;
  localStorage.setItem("language", next);
  location.reload();
}

/** Both languages stay side by side, so none can be forgotten */
export const t = (italian: string, english: string) => (language === "it" ? italian : english);
