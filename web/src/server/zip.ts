import { inflateRawSync } from "node:zlib";

const END = 0x06054b50;
const ENTRY = 0x02014b50;

/** The files in a zip, each one read only when it is asked for. Enough for the archives of this project: no passwords, under 4 GB. */
export function* readArchive(bytes: Uint8Array): Generator<{ name: string; read: () => Uint8Array }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== END) end--;
  if (end < 0) throw new Error("not a zip");

  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left--) {
    if (view.getUint32(at, true) !== ENTRY) throw new Error("a broken zip");
    const [method, packed, size] = [view.getUint16(at + 10, true), view.getUint32(at + 20, true), view.getUint32(at + 24, true)];
    const [nameSize, extraSize, noteSize] = [view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true)];
    const head = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameSize)).replaceAll("\\", "/");
    yield {
      name,
      read: () => {
        const start = head + 30 + view.getUint16(head + 26, true) + view.getUint16(head + 28, true);
        const data = bytes.subarray(start, start + packed);
        const file = method === 0 ? data : method === 8 ? inflateRawSync(data) : null;
        if (file?.length !== size) throw new Error(`cannot read ${name}`);
        return file;
      },
    };
    at += 46 + nameSize + extraSize + noteSize;
  }
}
