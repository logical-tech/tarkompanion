import { type ReactNode, useState } from "react";
import type { CatalogItem } from "../shared/types.ts";
import { Glyph } from "./icons.tsx";
import { t } from "./lang.ts";
import { format, Notice, Portrait, SearchField, Sheet } from "./ui.tsx";

export type Pick = { id: string; item?: CatalogItem; name: string; /** Lines under the name */ about: string[]; price: number; /** On the corner of the picture */ badge?: string; /** Name of its picture as built */ look?: string | null; /** A part shown on the other corner */ mounted?: CatalogItem; /** Other words it is found with */ words?: string };
export type PickGroup = { key: string; label: string; picks: Pick[] };

function Tile({ pick, isChosen, onPick }: { pick: Pick; isChosen: boolean; onPick: () => void }) {
  return (
    <button type="button" aria-pressed={isChosen} onClick={onPick} className="pressable grid h-full w-full grid-cols-1 content-start gap-2 rounded-sm border border-line p-2 text-left hover:bg-raised aria-pressed:border-brass aria-pressed:bg-raised">
      <span className="relative block">
        {pick.item ? <Portrait item={pick.item} look={pick.look} mounted={pick.mounted} className="h-24" /> : <span className="grid h-24 place-items-center border border-line text-muted"><Glyph name="close" className="size-7" /></span>}
        {pick.badge && <span className="absolute top-1 left-1 bg-ground/85 px-1.5 text-sm leading-6 font-semibold tabular-nums">{pick.badge}</span>}
        {isChosen && <span className="absolute top-1 right-1 grid size-6 place-items-center bg-brass text-onbrass"><Glyph name="check" className="size-4" /></span>}
      </span>
      <span className="min-w-0">
        <span className="line-clamp-2 leading-tight font-semibold" title={pick.name}>{pick.name}</span>
        {pick.about.map((line) => <span key={line} className="mt-0.5 block truncate text-sm leading-tight text-muted">{line}</span>)}
      </span>
      {pick.price > 0 && <span className="mt-auto text-sm tabular-nums">{format(Math.round(pick.price))} ₽</span>}
    </button>
  );
}

/** A window to choose by sight: pictures with their names, by kind, with a search */
export function KitPicker({ title, search, groups, first, chosen, filters, isBusy = false, onPick, onClose }: { title: string; search: string; groups: PickGroup[]; /** Goes before the others */ first?: Pick[]; chosen: string; /** Fields under the search */ filters?: ReactNode; isBusy?: boolean; onPick: (id: string) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const [only, setOnly] = useState("");
  // The kind may be gone after another filter
  const kind = groups.some((group) => group.key === only) ? only : "";
  const words = text.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const shown = groups
    .filter((group) => !kind || group.key === kind)
    .map((group) => ({ ...group, picks: group.picks.filter((pick) => {
      const all = `${pick.name} ${pick.item?.name ?? ""} ${pick.item?.shortName ?? ""} ${pick.about.join(" ")} ${pick.words ?? ""}`.toLocaleLowerCase();
      return words.every((word) => all.includes(word));
    }) }))
    .filter((group) => group.picks.length > 0);
  const chip = "btn-quiet shrink-0 px-3 text-sm whitespace-nowrap aria-pressed:border-brass aria-pressed:text-brass";
  return (
    <Sheet title={title} onClose={onClose} isWindow>
      {(close) => {
        const pick = (id: string) => { onPick(id); close(); };
        const tile = (one: Pick) => <li key={one.id}><Tile pick={one} isChosen={one.id === chosen} onPick={() => pick(one.id)} /></li>;
        const list = "grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4";
        return (
          <div className="grid grid-cols-1 gap-5">
            <div className="grid grid-cols-1 gap-3">
              <SearchField label={search} value={text} onChange={setText} />
              {filters}
              {groups.length > 1 && (
                <div role="group" aria-label={t("Tipo", "Kind")} className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] md:flex-wrap">
                  <button type="button" aria-pressed={!kind} className={chip} onClick={() => setOnly("")}>{t("Tutti", "All")}</button>
                  {groups.map((group) => <button key={group.key} type="button" aria-pressed={kind === group.key} className={chip} onClick={() => setOnly(group.key)}>{group.label}</button>)}
                </div>
              )}
            </div>
            <div aria-busy={isBusy} className={`grid grid-cols-1 gap-5 transition-opacity duration-150 ${isBusy ? "opacity-50 delay-100" : ""}`}>
            {first && !text && !kind && <ul className={list}>{first.map(tile)}</ul>}
            {shown.map((group) => (
              <section key={group.key}>
                <h3 className="mb-2 font-semibold">{group.label} <span className="font-normal text-muted tabular-nums">{group.picks.length}</span></h3>
                <ul className={list}>{group.picks.map(tile)}</ul>
              </section>
            ))}
            {shown.length === 0 && <Notice>{filters ? t("Niente con questa ricerca e questi filtri.", "Nothing with this search and these filters.") : t("Niente con questo nome.", "Nothing with this name.")}</Notice>}
            </div>
          </div>
        );
      }}
    </Sheet>
  );
}
