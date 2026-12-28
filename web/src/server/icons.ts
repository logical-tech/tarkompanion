import { join } from "node:path";
import { config } from "./config.ts";

const headers = { "Content-Type": "image/webp", "Cache-Control": "public, max-age=31536000, immutable" };
const loading = new Map<string, Promise<boolean>>();
const missing = new Map<string, number>();

async function download(tpl: string, kind: string, path: string) {
  try {
    const response = await fetch(`https://assets.tarkov.dev/${tpl}-${kind}.webp`, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return false;
    await Bun.write(path, await response.arrayBuffer());
    return true;
  } catch {
    return false;
  }
}

/** Pictures come from tarkov.dev the first time, then from this PC, so a LAN without internet still shows them */
export async function getIcon(name: string) {
  const [, tpl, large] = /^([0-9a-f]{24})(-large)?\.webp$/.exec(name) ?? [];
  if (!tpl) return new Response(null, { status: 404 });

  const path = join(config.dataDir, "icons", name);
  if (await Bun.file(path).exists()) return new Response(Bun.file(path), { headers });
  if (!config.downloadPictures || (missing.get(name) ?? 0) > Date.now()) return new Response(null, { status: 404 });

  let load = loading.get(name);
  if (!load) {
    load = download(tpl, large ? "base-image" : "icon", path).finally(() => loading.delete(name));
    loading.set(name, load);
  }
  if (await load) return new Response(Bun.file(path), { headers });

  missing.set(name, Date.now() + 10 * 60_000);
  return new Response(null, { status: 404 });
}
