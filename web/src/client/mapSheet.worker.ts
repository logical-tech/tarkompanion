/// <reference lib="webworker" />
import { findGround, findRange, type Grid, readSheets, type Sheet, type Whole } from "./mapSheet.ts";

export type SheetJob = { id: number; url: string; grid: Grid; isWhole: boolean };
export type SheetAnswer = { id: number; whole?: Whole; part?: Sheet; error?: string };

/** Reading a map takes a moment, and the page must go on moving meanwhile */
self.onmessage = async ({ data: { id, url, grid, isWhole } }: MessageEvent<SheetJob>) => {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`the site answered ${response.status}`);
    const sheets = readSheets(new Uint8Array(await response.arrayBuffer()), grid);
    const answer: SheetAnswer = isWhole
      ? { id, whole: { sheets: sheets.map((sheet) => ({ sheet, ground: sheet.kind === "floor" ? null : findGround(sheet, grid.pixel[0]) })), range: findRange(sheets) } }
      : { id, part: sheets[0] };
    const owned = sheets.flatMap(({ surface, cover, slim }) => [surface.buffer, ...(cover ? [cover.cells.buffer] : []), ...(slim ? [slim.under.buffer, slim.boxes.values.buffer, slim.boxes.cells.buffer] : [])]) as ArrayBuffer[];
    postMessage(answer, { transfer: owned });
  } catch (error) {
    postMessage({ id, error: String(error) } satisfies SheetAnswer);
  }
};
