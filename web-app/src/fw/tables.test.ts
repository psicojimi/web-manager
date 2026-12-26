// The Managers' hand-written tables against the pedal's own description (desc-baseline.txt, `desc` of the firmware
// they are built for). desc.ts applies only what differs from the baseline, so a table that falls behind it is never
// put right by a pedal: it has to fail here. The app's own wording and finer steps are on purpose.
import { describe, expect, it } from "vitest";
import * as web from "./fwParams";
import * as desktop from "../../../app/src/fwParams";
import { BASELINE_ITEMS } from "./desc";

const dec = (s = "") => decodeURIComponent(s);
/** ui.h enum ui_fmt, as desc.ts. */
const FMTS = ["tenth", "pct", "db", "ms", "list", "hz", "onoff", null, "q", "lcut", "hcut", "cent", "int", "int", "pan", "db", "db"];
const near = (a: number, b: number) => Math.abs(a - b) < 0.002;
type Param = { key: string; lo: number; hi: number; fmt: string; labels?: readonly string[]; themes?: boolean; bit?: number };

function differences(m: typeof web): string[] {
  const out: string[] = [];
  const settings = [...m.SETTINGS_GROUPS.flatMap((g) => g.settings), ...m.MIXER_SETTINGS] as Param[];
  const same = (where: string, mine: Param, [lo, hi, , fmt, labels]: string[]) => {
    if (!near(mine.lo, Number(lo))) out.push(`${where}: lo ${mine.lo}, pedal ${lo}`);
    if (!mine.themes && !near(mine.hi, Number(hi))) out.push(`${where}: hi ${mine.hi}, pedal ${hi}`);
    if (mine.fmt !== FMTS[Number(fmt)]) out.push(`${where}: ${mine.fmt}, pedal ${FMTS[Number(fmt)]}`);
    const n = labels ? labels.split(";").length : 0;
    if (mine.fmt === "list" && !mine.themes && mine.labels?.length !== n) out.push(`${where}: ${mine.labels?.length} options, pedal ${n}`);
  };
  const typed: Record<string, [readonly string[], readonly (readonly Param[])[]]> = {
    "1": [m.OD_TYPES, m.OD_PARAMS], "4": [m.EQ_TYPES, m.EQ_PARAMS], "5": [m.MOD_TYPES, m.MOD_PARAMS],
    "6": [m.DELAY_TYPES, m.DELAY_PARAMS], "7": [m.REV_TYPES, m.REV_PARAMS],
  };
  const single: Record<string, string> = { "0": "gate", "2": "amp", "3": "cab" };
  for (const item of BASELINE_ITEMS) {
    const f = item.split(",");
    if (f[0] === "s") {
      const [, key, lo, hi, step, fmt, , name, , labels] = f;
      if (name === undefined) continue; // (no menu shows it)
      const mine = settings.filter((s) => s.key === key);
      if (!mine.length) out.push(`setting ${key} is missing`);
      for (const s of mine) if (s.bit === undefined) same(`setting ${key}`, s, [lo, hi, step, fmt, labels]);
    } else if (f[0] === "t") {
      const [, kind, t, name] = f;
      if (typed[kind] && typed[kind][0][Number(t)] !== dec(name)) out.push(`type ${kind}.${t}: ${typed[kind][0][Number(t)]}, pedal ${dec(name)}`);
      const params = typed[kind] ? (typed[kind][1][Number(t)] ?? []) : (m.BLOCKS.find((b) => b.id === single[kind])!.params(0) as Param[]);
      const rows = f.slice(4).map((r) => r.split(":")).filter((r) => r[0] !== "amp_model" && r[0] !== "cab_ir"); // (slot pickers)
      for (const [key, , ...rest] of rows) {
        const p = params.find((x) => x.key === key);
        if (!p) out.push(`type ${kind}.${t}: ${key} is missing`);
        else same(`type ${kind}.${t} ${key}`, p, rest);
      }
      // (the pedal lists cab_len only when the IR can be cut)
      for (const p of params) if (p.key !== "cab_len" && !rows.some((r) => r[0] === p.key)) out.push(`type ${kind}.${t}: ${p.key} isn't the pedal's`);
    } else if (f[0] === "e") {
      const mine = f[1] === "3" ? m.GEQ_PRESETS : m.EQ_PRESETS[Number(f[1])];
      const pedal = f.slice(2).map((e) => e.split(":"));
      if (mine.length !== pedal.length) out.push(`EQ presets ${f[1]}: ${mine.length}, pedal ${pedal.length}`);
      else
        mine.forEach((x, i) => {
          const values = pedal[i][1].split(";").map(Number);
          if (x.name !== dec(pedal[i][0]) || x.values.length !== values.length || x.values.some((v, j) => !near(v, values[j]))) out.push(`EQ preset ${f[1]} ${x.name}`);
        });
    } else if (f[1] === "scenes" && "SCENE_NAMES" in m) {
      const pedal = f[2].split(";").map(dec);
      if (m.SCENE_NAMES.join() !== pedal.join()) out.push(`scene names differ`);
    }
  }
  return out;
}

describe("tables match the pedal's description", () => {
  it("web", () => expect(differences(web)).toEqual([]));
  it("desktop", () => expect(differences(desktop as unknown as typeof web)).toEqual([]));
});
