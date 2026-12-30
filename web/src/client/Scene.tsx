import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { language, languages, setLanguage, t } from "./lang.ts";
import { nameOf } from "./mapNames.ts";
import { type Aim, loadLand, Relief } from "./relief.ts";
import { Choice } from "./ui.tsx";

export type Backdrop = { canvas: RefObject<HTMLCanvasElement | null>; place: string; look: (aim: Aim) => void; wave: (letter?: number, isBad?: boolean) => void };

/** The land behind the page. The page works the same before it is there, and if it never comes. */
export function useBackdrop(isCalm: boolean): Backdrop {
  const canvas = useRef<HTMLCanvasElement>(null);
  const relief = useRef<Relief | null>(null);
  const [place, setPlace] = useState("");
  useEffect(() => {
    let isGone = false;
    loadLand().then((land) => {
      if (isGone || !canvas.current) return;
      try {
        relief.current = new Relief(canvas.current, land, isCalm);
        setPlace(land.place);
        canvas.current.toggleAttribute("data-shown", true);
      } catch (error) {
        console.warn("No land behind the page:", error);
      }
    });
    return () => {
      isGone = true;
      relief.current?.dispose();
      relief.current = null;
    };
  }, [isCalm]);
  return { canvas, place, look: (aim) => relief.current?.look(aim), wave: (letter, isBad) => relief.current?.wave(letter, isBad) };
}

/** The pages from before there is a profile on screen: the form at one side, the land all around */
export function Scene({ backdrop, isLeaving = false, isDense = false, children }: { backdrop: Backdrop; isLeaving?: boolean; /** Lists that may cover all of a phone */ isDense?: boolean; children: ReactNode }) {
  return (
    <div className="scene" data-leaving={isLeaving || undefined}>
      <canvas ref={backdrop.canvas} aria-hidden className="scene-land" />
      <div aria-hidden className="scene-veil" data-dense={isDense || undefined} />
      <main className={`scene-column relative grid min-h-dvh w-full gap-6 px-5 pt-20 pb-8 md:max-w-[33rem] md:px-14 md:pb-14 ${isDense ? "content-center" : "content-end"}`}>{children}</main>
      <div className="scene-side absolute top-4 right-4 md:top-6 md:right-6">
        <Choice hideLabel label={t("Lingua", "Language")} value={language} options={languages} onChange={setLanguage} />
      </div>
      {backdrop.place && (
        <p className="scene-side enter-fade fixed right-6 bottom-6 rounded-sm bg-ground/75 px-2.5 py-1 text-sm text-muted max-md:hidden">
          {t(`${nameOf(backdrop.place)}, misurata nelle vostre raid`, `${nameOf(backdrop.place)}, measured in your raids`)}
        </p>
      )}
      <div aria-hidden className="scene-cover" />
    </div>
  );
}
