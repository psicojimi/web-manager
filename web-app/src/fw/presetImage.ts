// A preset as the pedal stores it (firmware/drivers/presets.c), read piece by piece with `flash <offset>`.

export const PRESET_HEAD = 40;
const ENTRY = 20;
const VALUES_MAX = 200;

export interface StoredPreset {
  name: string;
  /** In order; the MIDI map's keys ("@…") can repeat. */
  values: [string, number][];
}

/** Where preset `n` (1…100) is. */
export const presetOffset = (n: number) => (n <= 20 ? 0xf60000 + (n - 1) * 0x1000 : 0x3e0000 + (n - 21) * 0x1000);

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const text = (b: Uint8Array) => {
  const end = b.indexOf(0);
  return new TextDecoder("latin1").decode(end < 0 ? b : b.subarray(0, end));
};

/** The whole image's length and its checksum, from its first 40 bytes; null: no preset there. */
export function readHead(b: Uint8Array): { length: number; crc: number } | null {
  if (b.length < PRESET_HEAD || text(b.subarray(0, 4)) !== "OSPR") return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = v.getUint32(8, true);
  if (v.getUint32(4, true) !== 1 || n > VALUES_MAX) return null;
  return { length: PRESET_HEAD + n * ENTRY, crc: v.getUint32(12, true) };
}

/** null: damaged, or no preset. */
export function parseImage(b: Uint8Array): StoredPreset | null {
  const head = readHead(b);
  if (!head || b.length < head.length || crc32(b.subarray(16, head.length)) !== head.crc) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const values: [string, number][] = [];
  for (let at = PRESET_HEAD; at < head.length; at += ENTRY) values.push([text(b.subarray(at, at + 15)), v.getFloat32(at + 16, true)]);
  return { name: text(b.subarray(16, 39)), values };
}

export function buildImage(p: StoredPreset): Uint8Array {
  const b = new Uint8Array(PRESET_HEAD + p.values.length * ENTRY);
  const v = new DataView(b.buffer);
  const put = (at: number, s: string, max: number) => b.set(new TextEncoder().encode(s).subarray(0, max), at);
  put(0, "OSPR", 4);
  v.setUint32(4, 1, true);
  v.setUint32(8, p.values.length, true);
  put(16, p.name, 23);
  p.values.forEach(([key, value], i) => {
    put(PRESET_HEAD + i * ENTRY, key, 15);
    v.setFloat32(PRESET_HEAD + i * ENTRY + 16, value, true);
  });
  v.setUint32(12, crc32(b.subarray(16)), true);
  return b;
}

/** The 16 bytes in the reply to `flash <offset>`; null: another reply, or damaged. */
export function parseFlash(line: string, offset: number): Uint8Array | null {
  const m = /@(?:0x)?([0-9a-f]+):((?: [0-9a-f]{2}){16})\s*$/i.exec(line);
  if (!m || Number.parseInt(m[1], 16) !== offset) return null;
  return Uint8Array.from(m[2].trim().split(" "), (x) => Number.parseInt(x, 16));
}
