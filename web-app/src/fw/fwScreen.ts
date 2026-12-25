// The pedal's screen over USB (commands.h fbsum, fb): a checksum for each band of 8 rows, then the bands that changed.

export const SCREEN_W = 320;
export const SCREEN_H = 240;
export const BAND_ROWS = 8;
const BANDS = SCREEN_H / BAND_ROWS;
const BAND_BYTES = SCREEN_W * BAND_ROWS * 2;

/** Why there is no picture: no screen memory, Screen sharing off, or a firmware without it. */
export type ScreenNote = "off" | "disabled" | "old";

export function parseSums(line: string): string[] | ScreenNote | null {
  if (line.startsWith("?")) return "old";
  if (!line.startsWith("fbsum ")) return null;
  const rest = line.slice(6).trim();
  if (rest === "off" || rest === "disabled") return rest;
  const sums = rest.split(/\s+/);
  return sums.length === BANDS ? sums : null;
}

/** The bands that changed, side by side ones together: [first, how many]. */
export function changedRuns(old: string[], sums: string[]): [number, number][] {
  const out: [number, number][] = [];
  sums.forEach((s, i) => {
    if (s === old[i]) return;
    const last = out.at(-1);
    if (last && last[0] + last[1] === i) last[1] += 1;
    else out.push([i, 1]);
  });
  return out;
}

/** `fb <band> <count> <base64>`: the bands' pixels; null: garbled. */
export function parseBands(line: string, band: number, count: number): Uint8Array | null {
  const head = `fb ${band} ${count} `;
  if (!line.startsWith(head)) return null;
  try {
    const px = Uint8Array.from(atob(line.slice(head.length).trim()), (c) => c.charCodeAt(0));
    return px.length === count * BAND_BYTES ? px : null;
  } catch {
    return null;
  }
}

/** RGB565, little-endian, as a canvas takes it. */
export function toRgba(px: Uint8Array): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(px.length * 2);
  for (let i = 0, j = 0; i < px.length; i += 2, j += 4) {
    const p = px[i] | (px[i + 1] << 8);
    const [r, g, b] = [p >> 11, (p >> 5) & 63, p & 31];
    out[j] = (r << 3) | (r >> 2);
    out[j + 1] = (g << 2) | (g >> 4);
    out[j + 2] = (b << 3) | (b >> 2);
    out[j + 3] = 255;
  }
  return out;
}
