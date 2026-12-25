import { crc32 } from "./presetImage";

export type Files = Map<string, Uint8Array>;

/** A zip with these files, not compressed. */
export function zip(files: Files): Uint8Array<ArrayBuffer> {
  const list = [...files].map(([name, data]) => ({ name: new TextEncoder().encode(name), data, crc: crc32(data) }));
  const size = list.reduce((sum, f) => sum + 76 + 2 * f.name.length + f.data.length, 22);
  const b = new Uint8Array(size);
  const v = new DataView(b.buffer);
  let at = 0;
  // version, flags, method, time, date (1 Jan 1980), checksum, sizes, the name's length
  const common = (to: number, f: (typeof list)[number]) => {
    v.setUint16(to, 20, true);
    v.setUint16(to + 8, 0x21, true);
    v.setUint32(to + 10, f.crc, true);
    v.setUint32(to + 14, f.data.length, true);
    v.setUint32(to + 18, f.data.length, true);
    v.setUint16(to + 22, f.name.length, true);
  };
  const starts = list.map((f) => {
    const start = at;
    v.setUint32(at, 0x04034b50, true);
    common(at + 4, f);
    b.set(f.name, at + 30);
    b.set(f.data, at + 30 + f.name.length);
    at += 30 + f.name.length + f.data.length;
    return start;
  });
  const central = at;
  list.forEach((f, i) => {
    v.setUint32(at, 0x02014b50, true);
    v.setUint16(at + 4, 20, true);
    common(at + 6, f);
    v.setUint32(at + 42, starts[i], true);
    b.set(f.name, at + 46);
    at += 46 + f.name.length;
  });
  v.setUint32(at, 0x06054b50, true);
  v.setUint16(at + 8, list.length, true);
  v.setUint16(at + 10, list.length, true);
  v.setUint32(at + 12, at - central, true);
  v.setUint32(at + 16, central, true);
  return b;
}

const FILE_MAX = 16 << 20;
const TOTAL_MAX = 64 << 20;

/** The files in a zip; null: it isn't one. */
export async function unzip(b: Uint8Array): Promise<Files | null> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let end = b.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) return null;
  const files: Files = new Map();
  let total = 0;
  let at = v.getUint32(end + 16, true);
  for (let i = v.getUint16(end + 10, true); i > 0; i--) {
    if (v.getUint32(at, true) !== 0x02014b50) return null;
    const length = v.getUint16(at + 28, true);
    const name = new TextDecoder().decode(b.subarray(at + 46, at + 46 + length));
    const full = v.getUint32(at + 24, true);
    total += full;
    if (full > FILE_MAX || total > TOTAL_MAX) throw new Error("It is too large.");
    const from = v.getUint32(at + 42, true);
    const start = from + 30 + v.getUint16(from + 26, true) + v.getUint16(from + 28, true);
    const data = b.slice(start, start + v.getUint32(at + 20, true));
    files.set(name, v.getUint16(at + 10, true) === 0 ? data : await inflate(data, full));
    at += 46 + length + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return files;
}

/** `length`: what the zip says will come out; more than that isn't taken in. */
async function inflate(data: Uint8Array<ArrayBuffer>, length: number): Promise<Uint8Array> {
  const out = new Uint8Array(length);
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  for (let at = 0; ; ) {
    const { value, done } = await reader.read();
    if (done) return out.subarray(0, at);
    out.set(value, at); // (throws a RangeError if it is too long)
    at += value.length;
  }
}
