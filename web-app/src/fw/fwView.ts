// Custom firmware build 202: an installed effect's view (open-stomp-firmware sdk/README.md, "Views"; osfx_abi.h
// struct osfx_view_*), as `fxinfo` tells it: view=<type>,<payload in hex>.

import { responseOf, type Band } from "./fwEq";

export interface ViewBand {
  kind: number;
  f: number | null; // knob index
  g: number | null;
  fMul: number;
  fLo: number;
  fHi: number;
  gMul: number;
  gAdd: number;
  q: number;
  qDb: number;
}
export type FxView =
  | { type: "eq"; bands: ViewBand[]; level: number | null; levelMul: number; levelAdd: number }
  | { type: "mic"; x: number | null; y: number | null; z: number | null; tilt: number | null; flip: number };

export function parseView(text: string | undefined | null, knobs: number): FxView | null {
  const [type, hex] = (text ?? "").split(",");
  if (!hex || hex.length % 2 || !/^[0-9a-f]+$/.test(hex)) return null;
  const d = new DataView(Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16)).buffer);
  const knob = (at: number) => (d.getUint8(at) < knobs ? d.getUint8(at) : null);
  const f32 = (at: number) => d.getFloat32(at, true);
  if (type === "2" && d.byteLength === 12) return { type: "mic", x: knob(0), y: knob(1), z: knob(2), tilt: knob(3), flip: d.getUint8(8) };
  if (type !== "1" || d.byteLength < 12) return null;
  const n = d.getUint8(0);
  if (n > 12 || d.byteLength !== 12 + n * 32) return null;
  const bands = Array.from({ length: n }, (_, i) => {
    const o = 12 + i * 32;
    return { kind: d.getUint8(o), f: knob(o + 1), g: knob(o + 2), fMul: f32(o + 4), fLo: f32(o + 8), fHi: f32(o + 12), gMul: f32(o + 16), gAdd: f32(o + 20), q: f32(o + 24), qDb: f32(o + 28) };
  });
  return { type: "eq", bands, level: knob(1), levelMul: f32(4), levelAdd: f32(8) };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const bandHz = (b: ViewBand, v: number[]) => (b.f == null ? b.fMul : clamp(v[b.f] * b.fMul, b.fLo, b.fHi));
export const bandDb = (b: ViewBand, v: number[]) => (b.g == null ? b.gAdd : v[b.g] * b.gMul + b.gAdd);

export function viewResponse(view: Extract<FxView, { type: "eq" }>, v: number[], hz: number[]): number[] {
  const kinds: Band["kind"][] = ["peak", "lshelf", "hshelf", "lcut", "hcut"];
  const bands: Band[] = view.bands.map((b) => {
    const kind = kinds[b.kind] ?? "peak";
    const f = bandHz(b, v);
    const db = clamp(bandDb(b, v), -36, 36);
    return { kind, hz: f, db, q: clamp(b.q + b.qDb * Math.abs(db), 0.05, 20), off: (kind === "lcut" && f <= 20) || (kind === "hcut" && f >= 20000) };
  });
  return responseOf(bands, view.level == null ? view.levelAdd : v[view.level] * view.levelMul + view.levelAdd, hz);
}
