// The pedal of the CUSTOM style, drawn here as the firmware draws it (open-stomp-firmware
// firmware/ui/ui_home_styles.inc: draw_pedal and the skin_* / art_* functions; keep the two alike), from the bytes
// `fxskin` sends: RGB565 pixels in a W x H tile, the pedal at (6, 4).

import { GLYPHS, OFF } from "./pedalFont";

export const TILE_W = 52;
export const TILE_H = 94;
export const PEDAL_W = 40;
/** The pedal's height: the normal view, and the compact one (under 60 px). */
export const PEDAL_H = { normal: 84, compact: 58 };

/** `fxinfo` block kinds as CUSTOM's icons number them (ui_home_custom.h UI_CICON_*). */
export const ICON = { GATE: 0, OD: 1, NAM: 2, IR: 3, EQ: 4, MOD: 5, DLY: 6, REV: 7, WAH: 8, AMP: 10, CMP: 11, DI: 12 } as const;
/** The first firmware with the DI's art (`fxskin f11`). */
export const DI_ART_BUILD = 212;
/** `fxskin f<k>`: the factory art of a kind (there is none for the Split, icon 9). */
export const factoryArtIndex = (icon: number) => icon - (icon > 9 ? 1 : 0);

interface Face {
  shape: number;
  pattern: number;
  cap: number;
  plate: number;
}
export interface Skin {
  views: number;
  body: number;
  accent: number;
  face: [Face, Face];
  art: number[];
  artCompact: number[];
}
export interface Art {
  pal: number[];
  bg: Uint8Array;
  pic: Uint8Array;
  mini: Uint8Array;
}

const SKIN_MAGIC = 0x314e4b53;
const SKIN_BYTES = 76;
const ART_BYTES = 2240;

const fromHex = (hex: string) => Uint8Array.from({ length: hex.length >> 1 }, (_, i) => parseInt(hex.substr(2 * i, 2), 16));
const u16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const words = (b: Uint8Array, at: number, n: number) => Array.from({ length: n }, (_, i) => u16(b, at + 2 * i));

export function parseSkin(hex: string): Skin | null {
  const b = fromHex(hex);
  if (b.length !== SKIN_BYTES || (u16(b, 0) | (u16(b, 2) << 16)) >>> 0 !== SKIN_MAGIC) return null;
  const face = (at: number): Face => ({ shape: b[at], pattern: b[at + 1], cap: b[at + 2], plate: b[at + 3] });
  return { views: b[5], body: u16(b, 6), accent: u16(b, 8), face: [face(12), face(16)], art: words(b, 20, 16), artCompact: words(b, 52, 12) };
}

export function parseArt(hex: string): Art | null {
  const b = fromHex(hex);
  if (b.length !== ART_BYTES) return null;
  return { pal: words(b, 0, 16), bg: b.subarray(32, 1712), pic: b.subarray(1712, 2112), mini: b.subarray(2112) };
}

const rgb = (r: number, g: number, b: number) => ((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3);
const BLACK = rgb(0x0c, 0x0c, 0x0e);
const WHITE = 0xffff;
const div = (a: number, b: number) => Math.trunc(a / b);

function blend(dst: number, src: number, a: number) {
  const dr = dst >> 11, dg = (dst >> 5) & 63, db = dst & 31;
  const r = dr + ((((src >> 11) - dr) * a) >> 8);
  const g = dg + (((((src >> 5) & 63) - dg) * a) >> 8);
  const b = db + ((((src & 31) - db) * a) >> 8);
  return (r << 11) | (g << 5) | b;
}
/** src over dst at n/d, as the firmware's integer division does it. */
function mix(dst: number, src: number, n: number, d: number) {
  const dr = dst >> 11, dg = (dst >> 5) & 63, db = dst & 31;
  const r = dr + div(((src >> 11) - dr) * n, d);
  const g = dg + div((((src >> 5) & 63) - dg) * n, d);
  const b = db + div(((src & 31) - db) * n, d);
  return (r << 11) | (g << 5) | b;
}
function inkOver(c: number) {
  const l = ((c >> 11) * 8 * 77 + ((c >> 5) & 63) * 4 * 150 + (c & 31) * 8 * 29) >> 8;
  return l > 112 ? rgb(0x0c, 0x0c, 0x10) : WHITE;
}
function isin(d: number) {
  d %= 360;
  if (d < 0) d += 360;
  const s = d >= 180 ? -1 : 1, x = d % 180, q = x * (180 - x);
  return s * div(4 * q * 256, 40500 - q);
}

const textWidth = (s: string) => [...s].reduce((w, ch) => w + (GLYPHS[ch.charCodeAt(0) - 32] ?? GLYPHS[31])[4], 0);
/** Where a line of capitals sits centred in by..by+bh. */
const capY = (by: number, bh: number) => {
  const [, h, , y0] = GLYPHS["H".charCodeAt(0) - 32];
  return by + div(bh - h, 2) - y0;
};

class Tile {
  readonly px: Uint16Array;
  constructor(bg: number) {
    this.px = new Uint16Array(TILE_W * TILE_H).fill(bg);
  }
  set(x: number, y: number, c: number) {
    if (x >= 0 && x < TILE_W && y >= 0 && y < TILE_H) this.px[y * TILE_W + x] = c;
  }
  fill(x: number, y: number, w: number, h: number, c: number) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, c);
  }
  tint(x: number, y: number, w: number, h: number, c: number, a: number) {
    for (let j = Math.max(y, 0); j < Math.min(y + h, TILE_H); j++)
      for (let i = Math.max(x, 0); i < Math.min(x + w, TILE_W); i++) this.px[j * TILE_W + i] = blend(this.px[j * TILE_W + i], c, a);
  }
  private over(x: number, y: number, c: number, n: number, d: number) {
    if (x >= 0 && x < TILE_W && y >= 0 && y < TILE_H) this.px[y * TILE_W + x] = mix(this.px[y * TILE_W + x], c, n, d);
  }
  /** A box with smooth corners (fb_rbox_aa). */
  rbox(x: number, y: number, w: number, h: number, r: number, c: number) {
    if (w <= 0 || h <= 0) return;
    if (r * 2 > h) r = h >> 1;
    if (r * 2 > w) r = w >> 1;
    const R = 8 * r;
    for (let i = 0; i < h; i++) {
      const cy = i < r ? i : i >= h - r ? h - 1 - i : -1;
      let k = 0;
      if (cy >= 0)
        for (; k < r; k++) {
          let cv = 0;
          for (let sy = 0; sy < 4; sy++)
            for (let sx = 0; sx < 4; sx++) {
              const dx = R - (8 * k + 2 * sx + 1), dy = R - (8 * cy + 2 * sy + 1);
              if (dx * dx + dy * dy <= R * R) cv++;
            }
          if (cv === 16) break;
          if (cv > 0) {
            this.over(x + k, y + i, c, cv, 16);
            if (x + w - 1 - k !== x + k) this.over(x + w - 1 - k, y + i, c, cv, 16);
          }
        }
      this.fill(x + k, y + i, w - 2 * k, 1, c);
    }
  }
  disc(cx: number, cy: number, r: number, c: number) {
    this.rbox(cx - r, cy - r, 2 * r, 2 * r, r, c);
  }
  knob(cx: number, cy: number, r: number, pct: number, rim: number, body: number, mark: number) {
    this.disc(cx, cy, r, rim);
    this.disc(cx, cy, r - 1, body);
    const a = -135 + div(pct * 27, 10), s = isin(a), c = isin(a + 90);
    for (let k = 0; k < r; k++) this.set(cx + div(k * s, 256), cy - div(k * c, 256), mark);
  }
  text(x: number, y: number, s: string, c: number) {
    let pen = x;
    for (const ch of s) {
      const [w, h, x0, y0, adv, alpha] = GLYPHS[ch.charCodeAt(0) - 32] ?? GLYPHS[31];
      for (let gx = 0; gx < w; gx++)
        for (let gy = 0; gy < h; gy++) {
          const a = parseInt(alpha[gx * h + gy], 16);
          if (a) this.over(pen + x0 + gx, y + y0 + gy, c, a, 15);
        }
      pen += adv;
    }
  }
}

export interface PedalLook {
  icon: number;
  /** The short name on the plate ("OD", "DL2"). */
  id: string;
  on: boolean;
  compact: boolean;
  /** The first two knobs, 0..100 (null: no knob). */
  knobs: (number | null)[];
  /** An installed effect's skin; null: a factory look. */
  skin: Skin | null;
  /** Colour art: the skin's own, or (no skin) the factory's of this kind. */
  art: Art | null;
  /** The single app: one that is off has no light line round it, as the pedal's screen draws. */
  plain?: boolean;
}

const view = (s: Skin, h: number) => (h < 60 && s.views & 2 ? 1 : s.views & 1 ? 0 : 1);

function inset(shape: number, k: number, w: number, h: number) {
  const e = h - 1 - k;
  if (shape === 1) {
    const d = Math.min(k, e);
    return d === 0 ? 3 : d < 3 ? 1 : 0;
  }
  if (shape === 2) {
    const c = w > 26 ? 7 : 4;
    return k < c ? c - k : e < c ? c - e : 0;
  }
  const r = shape === 3 && k < e ? w >> 1 : 5, d = r - Math.min(k, e);
  if (d <= 0) return 0;
  let q = 0;
  while ((q + 1) * (q + 1) <= r * r - d * d) q++;
  return r - q;
}

function pattern(p: number, x: number, y: number, w: number, h: number) {
  switch (p) {
    case 1: return y % 10 < 4;
    case 2: return x % 6 === 2;
    case 3: return (x + y) % 12 < 5;
    case 4: return ((div(x, 6) ^ div(y, 6)) & 1) === 1;
    case 5: return x % 7 > 1 && x % 7 < 4 && y % 7 > 1 && y % 7 < 4;
    case 6: return y < div(h * 45, 100);
    case 7: return (y + (x % 12 < 6 ? x % 6 : 6 - (x % 6))) % 14 < 4;
    case 8: return x > 2 && x < w - 3 && y > 2 && y < h - 3 && (x < 5 || x > w - 6 || y < 5 || y > h - 6);
    default: return false;
  }
}

function emblem(t: Tile, x: number, y: number, n: number, art: number[], src: number, c: number, line: number, round: boolean) {
  for (let pass = round ? 0 : 1; pass < 2; pass++)
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        if (!((art[div(j * src, n)] >> (src - 1 - div(i * src, n))) & 1)) continue;
        if (pass) t.set(x + i, y + j, c);
        else t.fill(x + i - 1, y + j - 1, 3, 3, line);
      }
}

function name(t: Tile, cx: number, y: number, w: number, id: string) {
  return (c: number) => {
    // (the firmware's small 5x7 fallback for names too wide isn't needed: every tag fits)
    let s = id;
    while (s && textWidth(s) > w) s = s.slice(0, -1);
    t.text(cx - (textWidth(s) >> 1), capY(y, 14), s, c);
  };
}

function skinName(t: Tile, cx: number, y: number, w: number, id: string, plate: number, on: boolean, ink: number, line: number) {
  if (plate === 1 || plate === 2) {
    const bg = !on ? OFF.surface2 : plate === 1 ? rgb(0xf4, 0xee, 0xdc) : rgb(0x10, 0x10, 0x14);
    t.rbox(cx - (w >> 1) + 1, y, w - 2, 14, 2, bg);
    name(t, cx, y, w - 3, id)(!on ? OFF.muted : plate === 1 ? BLACK : WHITE);
    return;
  }
  for (let k = 0; on && k < 4; k++) name(t, cx + (k === 0 ? 1 : 0) - (k === 1 ? 1 : 0), y + (k === 2 ? 1 : 0) - (k === 3 ? 1 : 0), w - 2, id)(line);
  name(t, cx, y, w - 2, id)(ink);
}

const led = (t: Tile, x: number, y: number, on: boolean, glow = false) => {
  // (the single app: a lit one glows round itself, to tell it from a dark skin)
  if (on && glow) {
    const red = rgb(0xff, 0x30, 0x28);
    t.tint(x - 2, y, 10, 6, red, 70);
    t.tint(x, y - 2, 6, 10, red, 70);
    t.tint(x - 1, y - 1, 8, 8, red, 90);
  }
  t.rbox(x, y, 6, 6, 3, on ? rgb(0xff, 0xf0, 0xe8) : rgb(0x30, 0x10, 0x10));
  if (on) t.rbox(x + 1, y + 1, 4, 4, 2, rgb(0xff, 0x30, 0x28));
};

/** LED, then the switch under it. */
function foot(t: Tile, cx: number, y: number, on: boolean, glow = false) {
  led(t, cx - 3, y - 20, on, glow);
  t.disc(cx, y - 8, 7, on ? rgb(0x30, 0x30, 0x38) : OFF.dim);
  t.disc(cx, y - 8, 6, on ? rgb(0xe8, 0xea, 0xf0) : OFF.muted);
  t.disc(cx, y - 8, 4, on ? rgb(0x80, 0x84, 0x90) : OFF.dim);
  t.disc(cx, y - 9, 3, on ? rgb(0xd8, 0xdc, 0xe4) : OFF.muted);
}

function knobs(t: Tile, x: number, y: number, w: number, look: PedalLook, body: number, mark: number) {
  const cx = x + (w >> 1), r = w >= 34 ? 6 : w >= 24 ? 5 : 4, dx = (w >> 2) + (w < 30 ? 1 : 0);
  look.knobs.slice(0, 2).forEach((pct, k) => {
    if (pct != null) t.knob(cx + (k ? dx : -dx), y + 5 + r, r, pct, BLACK, body, mark);
  });
}

function screw(t: Tile, x: number, y: number, on: boolean) {
  t.disc(x, y, 2, on ? rgb(0x40, 0x40, 0x48) : OFF.dim);
  t.set(x - 1, y - 1, on ? WHITE : OFF.muted);
  t.set(x, y, on ? rgb(0xc8, 0xcc, 0xd4) : OFF.surface);
}

function jacks(t: Tile, x: number, y: number, w: number, on: boolean) {
  for (let s = 0; s < 2; s++) {
    const jx = s ? x + w : x - 2;
    t.fill(jx, y - 3, 2, 7, on ? rgb(0xa8, 0xac, 0xb8) : OFF.dim);
    t.fill(jx, y - 1, 2, 1, on ? WHITE : OFF.muted);
  }
}

/** The lower shade, an outline, a light on top. */
function relief(t: Tile, x: number, y: number, w: number, h: number, shape: number, on: boolean) {
  const py = h - div(h * 2, 5);
  for (let k = 0; k < h; k++) {
    const i = inset(shape, k, w, h);
    if (k >= py) t.tint(x + i, y + k, w - 2 * i, 1, 0, on ? (k === py ? 140 : 75) : 30);
    else if (k === py - 1) t.tint(x + i, y + k, w - 2 * i, 1, WHITE, on ? 70 : 15);
    t.tint(x + i, y + k, 1, 1, 0, on ? 130 : 0);
    t.tint(x + w - 1 - i, y + k, 1, 1, 0, on ? 150 : 0);
    t.tint(x + i + 1, y + k, 1, 1, WHITE, on ? 55 : 0);
    t.tint(x + w - 2 - i, y + k, 1, 1, 0, on ? 60 : 0);
  }
  const a = inset(shape, 1, w, h), z = inset(shape, h - 1, w, h);
  t.tint(x + a + 1, y + 1, w - 2 * a - 2, 1, WHITE, on ? 140 : 30);
  t.tint(x + z, y + h - 2, w - 2 * z, 2, 0, on ? 120 : 40);
}

/* ---- the amp head (shape 4): what both its looks share ---- */
function headBox(t: Tile, x: number, y0: number, w: number, bh: number, on: boolean) {
  const cx = x + (w >> 1), edge = on ? rgb(0x70, 0x70, 0x78) : OFF.dim;
  t.rbox(cx - (w >> 2), y0 - 3, w >> 1, 5, 2, edge);
  t.rbox(cx - (w >> 2) + 3, y0 - 1, (w >> 1) - 6, 3, 1, OFF.surface2);
  t.rbox(x - 1, y0, w + 2, bh, 4, edge);
  t.rbox(x, y0 + 1, w, bh - 2, 3, on ? rgb(0x12, 0x12, 0x14) : OFF.surface);
  t.fill(x + 3, y0 + bh, 5, 2, edge);
  t.fill(x + w - 8, y0 + bh, 5, 2, edge);
}
function headPanel(t: Tile, x: number, w: number, py: number, ph: number, low: boolean, look: PedalLook) {
  const on = look.on, knob = on ? rgb(0x14, 0x14, 0x16) : OFF.surface2;
  if (low) {
    for (let k = 0; k < (w >= 34 ? 4 : 2); k++) t.disc(x + 6 + div(k * (w - 17), w >= 34 ? 3 : 1), py + (ph >> 1), 2, knob);
  } else
    look.knobs.slice(0, 2).forEach((pct, k) => {
      if (pct != null)
        t.knob(w >= 34 ? x + 10 + k * 14 : x + (w >> 1) - 5 + k * 10, py + (ph >> 1), w >= 34 ? 5 : 4, pct, BLACK, knob, on ? WHITE : OFF.muted);
    });
  if (low || w >= 34) t.rbox(x + w - 9, py + (ph >> 1) - 3, 6, 6, 3, on ? rgb(0xff, 0x30, 0x28) : rgb(0x30, 0x10, 0x10));
}
const headScrews = (t: Tile, x: number, y0: number, w: number, bh: number, on: boolean) => {
  for (let k = 0; k < 4; k++) screw(t, k & 1 ? x + w - 3 : x + 2, k & 2 ? y0 + bh - 3 : y0 + 2, on);
};

function skinHead(t: Tile, x: number, y: number, w: number, h: number, look: PedalLook, s: Skin) {
  const on = look.on, low = h < 60, v = view(s, h), f = s.face[v];
  const src = v ? 12 : 16, n = low ? 12 : 16, cx = x + (w >> 1);
  const ph = low ? 9 : 13, gh = n + (low ? 6 : 4), bh = gh + ph + 4;
  const y0 = y + ((h - bh - 5) >> 1) + 3, top = f.pattern === 6;
  const grille = on ? s.body : OFF.surface, accent = on ? s.accent : blend(OFF.surface, s.accent, 70);
  headBox(t, x, y0, w, bh, on);
  const gy = y0 + 2 + (top ? ph : 0), py = top ? y0 + 2 : y0 + 2 + gh;
  for (let k = 0; k < gh; k++)
    for (let i = 0; i < w - 4; i++) {
      const lit = f.pattern === 3 ? (i + k) % 8 === 0 || (i - k + 64) % 8 === 0 : i % 3 === 0 && k % 3 === 0;
      t.set(x + 2 + i, gy + k, lit ? blend(grille, accent, f.pattern === 3 ? 150 : 80) : grille);
    }
  t.fill(x + 2, top ? gy : gy + gh - 1, w - 4, 1, accent);
  t.fill(x + 2, py, w - 4, ph, accent);
  headPanel(t, x, w, py, ph, low, look);
  t.tint(x + 2, gy + (gh >> 1), w - 4, gh - (gh >> 1) - 1, 0, on ? 60 : 20);
  t.tint(x + 3, y0 + 1, w - 6, 1, WHITE, on ? 120 : 30);
  headScrews(t, x, y0, w, bh, on);
  emblem(t, cx - (n >> 1), gy + 2, n, v ? s.artCompact : s.art, src, on ? s.accent : OFF.dim, on ? BLACK : OFF.surface, on);
}

function skinPedal(t: Tile, x: number, y: number, w: number, h: number, look: PedalLook, s: Skin) {
  if (s.face[view(s, h)].shape === 4) return skinHead(t, x - 1, y, w + 2, h, look, s);
  const on = look.on, low = h < 60, v = view(s, h), f = s.face[v];
  const body = on ? s.body : OFF.surface, accent = on ? s.accent : blend(OFF.surface, s.accent, 70);
  const ink = on ? inkOver(body) : OFF.muted, line = ink === WHITE ? BLACK : WHITE;
  for (let k = 0; k < h; k++) {
    const i0 = inset(f.shape, k, w, h);
    for (let i = i0; i < w - i0; i++) t.set(x + i, y + k, pattern(f.pattern, i, k, w, h) ? accent : body);
    if (!on && !look.plain) {
      t.set(x + i0, y + k, OFF.dim);
      t.set(x + w - 1 - i0, y + k, OFF.dim);
    }
  }
  if (!on && !look.plain) {
    const a = inset(f.shape, 0, w, h), z = inset(f.shape, h - 1, w, h);
    t.fill(x + a, y, w - 2 * a, 1, OFF.dim);
    t.fill(x + z, y + h - 1, w - 2 * z, 1, OFF.dim);
  }
  relief(t, x, y, w, h, f.shape, on);
  if (!low && w >= 33) {
    jacks(t, x, y + (h >> 1) - 8, w, on);
    if (f.shape !== 3) {
      screw(t, x + 4, y + h - 5, on);
      screw(t, x + w - 5, y + h - 5, on);
    }
  }
  const art = v ? s.artCompact : s.art, src = v ? 12 : 16, cx = x + (w >> 1);
  const drawn = art.some((row) => row !== 0);
  const ec = on ? s.accent : OFF.dim, el = on ? inkOver(s.accent) : OFF.surface;
  let ny: number, top: number, n: number;
  if (low) {
    n = h >= 40 && drawn ? 12 : 0;
    top = y + 4;
    ny = n ? y + 18 : y + ((h - 9 - 14) >> 1);
    led(t, cx - 3, y + h - 9, on, look.plain);
  } else {
    const cap =
      f.cap === 1 ? rgb(0xf0, 0xe4, 0xc4) : f.cap === 2 ? rgb(0xc8, 0xcc, 0xd4) : f.cap === 3 ? s.accent : rgb(0x20, 0x20, 0x24);
    const r = w >= 34 ? 6 : w >= 24 ? 5 : 4, kb = y + 5 + 2 * r;
    knobs(t, x, y + (f.shape === 3 ? 3 : 0), w, look, on ? cap : OFF.surface2, on ? inkOver(cap) : OFF.muted);
    ny = y + h - 36;
    const room = ny - kb - 3;
    n = !drawn ? 0 : room >= 17 && w >= 19 ? 16 : room >= 12 ? 12 : 0;
    top = kb + 2 + div(room - n, 2) + (f.shape === 3 ? 2 : 0);
    if (!n) ny = kb + div(y + h - 22 - kb - 14, 2);
    foot(t, cx, y + h, on, look.plain);
  }
  if (n) emblem(t, cx - (n >> 1), top, n, art, src, ec, el, on);
  skinName(t, cx, ny, w, look.id, f.plate, on, ink, line);
}

/* ---- colour art ---- */

/** The art's palette as drawn: off, grey and dim. */
function artPal(a: Art, on: boolean) {
  if (on) return a.pal;
  return a.pal.map((c) => {
    const g = 6 + div(div(((c >> 11) * 2 + ((c >> 5) & 63) + (c & 31) * 2), 4) * 2, 5);
    return (((g >> 1) << 11) | (g << 5) | ((g >> 1) + 2)) & 0xffff;
  });
}
const nibble = (px: Uint8Array, k: number) => (k & 1 ? px[k >> 1] & 15 : px[k >> 1] >> 4);

function sprite(t: Tile, cx: number, y: number, sw: number, sh: number, px: Uint8Array, pal: number[], x0: number, x1: number) {
  for (let j = 0; j < sh; j++)
    for (let i = 0; i < sw; i++) {
      const c = nibble(px, j * sw + i), x = cx - (sw >> 1) + i;
      if (c && x >= x0 && x < x1) t.set(x, y + j, pal[c]);
    }
}
/** The background's row r, w px wide from x. */
function artRow(t: Tile, x: number, y: number, from: number, to: number, w: number, r: number, a: Art, pal: number[]) {
  const row = Math.min(r, 83) * 40, off = div(40 - w, 2);
  for (let i = from; i < to; i++) {
    const u = Math.max(0, Math.min(39, off + i));
    t.set(x + i, y, pal[nibble(a.bg, row + u)]);
  }
}

function artHead(t: Tile, x: number, y: number, w: number, h: number, look: PedalLook, s: Skin, a: Art) {
  const on = look.on, low = h < 60, small = w < 32 || h < 50;
  const cx = x + (w >> 1), ph = low ? 9 : 13, gh = small ? 18 : 27, bh = gh + ph + 4;
  const y0 = y + ((h - bh - 5) >> 1) + 3, gy = y0 + 2, py = gy + gh;
  const accent = on ? s.accent : blend(OFF.surface, s.accent, 70);
  const pal = artPal(a, on);
  headBox(t, x, y0, w, bh, on);
  for (let j = 0; j < gh; j++) artRow(t, x, gy + j, 2, w - 2, w, 10 + j, a, pal);
  sprite(t, cx, gy + 1, small ? 16 : 32, small ? 16 : 25, small ? a.mini : a.pic, pal, x + 2, x + w - 2);
  t.fill(x + 2, py - 1, w - 4, 1, BLACK);
  t.fill(x + 2, py, w - 4, ph, accent);
  headPanel(t, x, w, py, ph, low, look);
  headScrews(t, x, y0, w, bh, on);
}

/** Shape, knobs, plate, LED and switch, with the art printed on it. */
function artPedal(t: Tile, x: number, y: number, w: number, h: number, look: PedalLook, a: Art) {
  const s = look.skin, f = s ? s.face[view(s, h)] : null, on = look.on;
  if (s && f?.shape === 4) return artHead(t, x - 1, y, w + 2, h, look, s, a);
  const low = h < 60, small = w < 30 || h < 50;
  const gold = !s && (look.icon === ICON.NAM || look.icon === ICON.IR);
  const shape = f ? f.shape : 0, cx = x + (w >> 1);
  const plate = on ? rgb(0xf0, 0xc0, 0x40) : OFF.surface2;
  const pal = artPal(a, on);
  for (let k = 0; k < h; k++) {
    const i = inset(shape, k, w, h);
    artRow(t, x, y + k, i, w - i, w, k, a, pal);
  }
  relief(t, x, y, w, h, shape, on);
  let prev = inset(shape, 0, w, h);
  const line = on || look.plain ? BLACK : OFF.dim;
  for (let k = 0; k < h; k++) {
    const i = inset(shape, k, w, h), lo = Math.min(i, prev), n = Math.abs(i - prev) + 1;
    t.fill(x + lo, y + k, n, 1, line);
    t.fill(x + w - lo - n, y + k, n, 1, line);
    prev = i;
  }
  const topIn = inset(shape, 0, w, h), endIn = inset(shape, h - 1, w, h);
  t.fill(x + topIn, y, w - 2 * topIn, 1, line);
  t.fill(x + endIn, y + h - 1, w - 2 * endIn, 1, line);
  let ny: number, top: number;
  if (!low) {
    const r = w >= 34 ? 6 : w >= 24 ? 5 : 4;
    const has = !!s || look.icon !== ICON.IR;
    ny = y + h - 39;
    if (gold && look.icon === ICON.NAM) {
      t.fill(x + 2, y + 2, w - 4, 2 * r + 7, BLACK);
      t.fill(x + 3, y + 3, w - 6, 2 * r + 5, plate);
    }
    const cap = !on
      ? OFF.surface2
      : !f
        ? look.icon === ICON.EQ ? rgb(0xf0, 0xe4, 0xc4) : rgb(0x20, 0x20, 0x28)
        : f.cap === 1 ? rgb(0xf0, 0xe4, 0xc4) : f.cap === 2 ? rgb(0xc8, 0xcc, 0xd4) : f.cap === 3 ? s!.accent : rgb(0x20, 0x20, 0x24);
    if (has) knobs(t, x, y + (shape === 3 ? 3 : 0), w, look, cap, on ? inkOver(cap) : OFF.muted);
    top = has ? y + 7 + 2 * r : y + 4;
  } else {
    ny = y + h - 24;
    top = y + 1;
  }
  const room = ny - top - 1;
  if (!small && room >= 25) sprite(t, cx, top + div(room - 25, 2), 32, 25, a.pic, pal, x + 1, x + w - 1);
  else sprite(t, cx, top + div(room - 16, 2), 16, 16, a.mini, pal, x + 1, x + w - 1);
  if (f) skinName(t, cx, ny, w, look.id, f.plate, on, on ? WHITE : OFF.muted, BLACK);
  else {
    t.rbox(x + 2, ny, w - 4, 14, 2, gold ? plate : BLACK);
    name(t, cx, ny, w - 3, look.id)(!on ? OFF.muted : gold ? BLACK : WHITE);
  }
  if (!low) {
    if (w >= 33) {
      jacks(t, x, y + (h >> 1) - 8, w, on);
      screw(t, x + 4, y + h - 5, on);
      screw(t, x + w - 5, y + h - 5, on);
    }
    foot(t, cx, y + h, on, look.plain);
  } else led(t, cx - 3, y + h - 9, on, look.plain);
}

function draw(t: Tile, look: PedalLook) {
  const x = 6, y = 4, w = PEDAL_W, h = look.compact ? PEDAL_H.compact : PEDAL_H.normal;
  const s = look.skin;
  if (!s || s.face[view(s, h)].shape !== 4) t.tint(x + 2, y + h, w - 2, 2, 0, 120);
  if (look.art) artPedal(t, x, y, w, h, look, look.art);
  else if (s) skinPedal(t, x, y, w, h, look, s);
}

/** The tile as RGBA pixels, what the firmware leaves untouched see-through: drawn on black and on white. */
export function renderPedal(look: PedalLook): Uint8ClampedArray {
  const a = new Tile(0), b = new Tile(WHITE);
  draw(a, look);
  draw(b, look);
  const out = new Uint8ClampedArray(TILE_W * TILE_H * 4);
  const channels = (v: number) => [((v >> 11) << 3) | (v >> 13), (((v >> 5) & 63) << 2) | ((v >> 9) & 3), ((v & 31) << 3) | ((v >> 2) & 7)];
  for (let i = 0; i < a.px.length; i++) {
    const [r, g, bl] = channels(a.px[i]);
    const alpha = 255 - Math.max(0, channels(b.px[i])[1] - g);
    if (alpha <= 0) continue;
    out.set([div(r * 255, alpha), div(g * 255, alpha), div(bl * 255, alpha), alpha], 4 * i);
  }
  return out;
}
