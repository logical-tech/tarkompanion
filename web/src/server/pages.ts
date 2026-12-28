import { join, normalize, sep } from "node:path";
import { config } from "./config.ts";

/**
 *  Files of the page by address, when they are inside the program. SPT refuses a mod with .js files in its folder, taking
 *  it for one of the old kind, so the package cannot have them beside it. Filled by the entry made in scripts/release.ts.
 */
export const packed = new Map<string, string>();

const dist = join(config.root, "dist");

/** Null for an address that cannot be read, undefined when there is no such file */
export async function findPage(address: string) {
  try {
    address = decodeURIComponent(address);
  } catch {
    return null;
  }
  if (packed.size) {
    const path = packed.get(address);
    return path ? new Response(Bun.file(path), { headers: { "Content-Type": Bun.file(address).type } }) : undefined;
  }
  const path = normalize(join(dist, address));
  return path.startsWith(dist + sep) && (await Bun.file(path).exists()) ? new Response(Bun.file(path)) : undefined;
}
