import { describe, expect, it } from "vitest";
import { fitSlots, packFile, places, readPackFile, type FilePreset, type PresetPack } from "./presetFile";
import { buildImage, parseFlash, parseImage, presetOffset, readHead, type StoredPreset } from "./presetImage";
import { chainSteps, differences, sceneSteps, takeApart } from "./presetWrite";
import { chainValues, soundPlan, valuesWith, type Step, type Values } from "./soundPlan";
import { changedRuns, parseBands, parseSums, toRgba } from "./fwScreen";

const show = (steps: Step[]) => steps.map((s) => ("key" in s ? `${s.key} ${s.value}` : `chain ${s.chain}`));
const v = (o: Record<string, number>): Values => new Map(Object.entries(o));

const P: StoredPreset = {
  name: "Edge Breakup",
  values: [["chain_free", 1], ["pos_gate", -1], ["pos_drive", 1], ["pos_amp", 0], ["pos_cab", -1], ["pos_eq", -1], ["pos_mod", -1], ["pos_delay", -1], ["pos_rev", -1], ["pos_drive2", 2],
    ["amp_model", 3], ["drive2_type", 4], ["drive2_k0", 0.25], ["2amp_in", 6], ["3drive2_type", 1], ["@Bamp_in", 11 + 128 * 10 + 16384 * 90], ["@-", 7], ["[drive2", 0], ["]drive2", 1]],
};

describe("a preset's image", () => {
  it("comes back as it was", () => {
    const b = buildImage(P);
    expect(readHead(b)?.length).toBe(40 + 20 * P.values.length);
    expect(parseImage(b)).toEqual({ name: P.name, values: P.values.map(([k, x]) => [k, Math.fround(x)]) });
    b[60] ^= 1;
    expect(parseImage(b)).toBeNull();
    expect(readHead(new Uint8Array(40).fill(255))).toBeNull();
  });
  it("is where the pedal keeps it", () => {
    expect([1, 20, 21, 100].map(presetOffset)).toEqual([0xf60000, 0xf73000, 0x3e0000, 0x42f000]);
  });
  it("is read from the replies to flash", () => {
    const l = "flash id 00ef4018 refused 0 sr1 00 sr2 02 @00f60000: 4f 53 50 52 01 00 00 00 02 00 00 00 aa bb cc dd";
    expect(parseFlash(l, 0xf60000)?.slice(0, 4)).toEqual(new Uint8Array([0x4f, 0x53, 0x50, 0x52]));
    expect(parseFlash(l, 0xf60010)).toBeNull();
    expect(parseFlash(l.slice(0, -3), 0xf60000)).toBeNull();
  });
});

describe("preset files", () => {
  const one = (name: string, number: number | null, slots: FilePreset["slots"] = {}): FilePreset => ({ ...P, name, number, slots });
  const pack = (...presets: FilePreset[]): PresetPack => ({ exported: "2026-12-25T15:00:00.000Z", firmware: "1.2.2", presets });
  it("come back as they were", async () => {
    for (const p of [pack(one("A", 3, { nam: { slot: 4, name: "SVT" } })), pack(one("A", 3), one("B", 4))]) expect(await readPackFile(packFile(p))).toEqual(p);
  });
  it("say what is wrong", async () => {
    await expect(readPackFile(new Uint8Array([1, 2, 3]))).rejects.toThrow("isn't a preset file");
    await expect(readPackFile(packFile(pack({ ...one("A", 1), values: [["amp in", 1]] })))).rejects.toThrow("damaged");
  });
  it("find the models on this pedal by their names", () => {
    const p = one("A", 1, { nam: { slot: 4, name: "SVT-VR" }, ir: { slot: 1, name: "8x10" } });
    const { preset, missing } = fitSlots(p, ["B15", "SVT-VR"], ["4x10"]);
    expect(new Map(preset.values).get("amp_model")).toBe(1);
    expect(missing).toEqual(["8x10"]);
  });
  it("go to empty places only", () => {
    expect(places([one("A", 2), one("B", 1), one("C", null), one("D", 9)], ["x", null, null, null])).toEqual([2, 3, 4, 9]);
    expect(places([one("A", 1)], ["x"])).toEqual([null]);
  });
});

describe("a preset as commands", () => {
  const parts = takeApart(P);
  it("has its chain, its scenes and its maps", () => {
    expect(show(chainSteps(parts))).toEqual(["chain amp,drive,drive2"]);
    expect(parts.maps).toEqual(["cc set p 11 amp_in 10 90 2", "cc set p 7 none 0 0 0", "fsmap set l drive2 0 1"]);
    // (drive2_k1: at type 0's default, which the preset leaves out and type 4 would change)
    const s = sceneSteps(parts, v({ drive2_type: 0, drive2_k0: 0.5, drive2_k1: 0.4, amp_in: 0, amp_mode: 1 }));
    expect(show(s[0].steps)).toEqual(["drive2_type 4", "amp_model 3", "drive2_k0 0.25", "map_own 1", "drive2_k1 0.4", "amp_mode 0", "cab_len 0"]);
    expect(s[1]).toEqual({ scene: 2, steps: [{ key: "amp_in", value: 6 }] });
    expect(show(s[2].steps)).toEqual(["drive2_type 1", "drive2_k0 0.25", "drive2_k1 0.4"]);
  });
  it("tells what came out different", () => {
    expect(differences(P, { ...P, values: [...P.values].reverse() })).toEqual([]);
    expect(differences(P, { ...P, values: P.values.slice(1) })).toEqual(["chain_free"]);
  });
});

describe("from one sound to another", () => {
  const now = v({ chain_free: 1, pos_split: 0, pos_amp: 1, pos_cab: 2, pos_gate: -1, pos_drive: -1, pos_eq: -1, pos_mod: -1, pos_delay: -1, pos_rev: -1, row_amp: 1, row_cab: 0, amp_in: 2, drive2_type: 3, drive2_k0: 0.1 });
  it("sends only what differs", () => {
    expect(soundPlan(now, now)).toEqual([]);
    expect(show(soundPlan(now, v({ amp_in: 3, drive2_k0: 0.1 })))).toEqual(["amp_in 3"]);
  });
  it("brings a type's knobs along", () => {
    const before = valuesWith("drive2_type", now);
    expect(show(soundPlan(new Map([...now, ["drive2_type", 5]]), before))).toEqual(["drive2_type 3", "drive2_k0 0.1"]);
  });
  it("puts the chain back", () => {
    const before = chainValues(now);
    // taken out of the row; removed; the Split removed
    expect(show(soundPlan(new Map([...now, ["row_amp", 0]]), before))).toEqual(["row_amp 1"]);
    expect(show(soundPlan(new Map([...now, ["pos_amp", -1], ["pos_cab", 1], ["row_amp", 0]]), before))).toEqual(["chain split,amp,cab", "row_amp 1"]);
    expect(show(soundPlan(new Map([...now, ["pos_split", -1], ["pos_amp", 0], ["pos_cab", 1], ["row_amp", 0]]), before))).toEqual(["chain split,amp,cab", "row_amp 1"]);
    expect(show(soundPlan(v({ chain_free: 1, pos_gate: 0 }), v({ chain_free: 1, pos_gate: -1, pos_drive: -1, pos_amp: -1, pos_cab: -1, pos_eq: -1, pos_mod: -1, pos_delay: -1, pos_rev: -1 })))).toEqual(["chain empty"]);
  });
});

describe("the pedal's screen", () => {
  it("is read a run of changed bands at a time", () => {
    const sums = Array.from({ length: 30 }, (_, i) => String(i));
    expect(parseSums(`fbsum ${sums.join(" ")}`)).toEqual(sums);
    expect([parseSums("fbsum disabled"), parseSums("? fbsum"), parseSums("ok")]).toEqual(["disabled", "old", null]);
    expect(changedRuns([], sums)).toEqual([[0, 30]]);
    expect(changedRuns(sums, sums.map((s, i) => ([0, 1, 5].includes(i) ? "x" : s)))).toEqual([[0, 2], [5, 1]]);
  });
  it("takes whole bands only", () => {
    const px = new Uint8Array(5120);
    px.set([0x00, 0xf8, 0xe0, 0x07]);
    const line = `fb 3 1 ${btoa(String.fromCharCode(...px))}`;
    const got = parseBands(line, 3, 1)!;
    expect([...toRgba(got).slice(0, 8)]).toEqual([255, 0, 0, 255, 0, 255, 0, 255]);
    expect(parseBands(line.slice(0, -8), 3, 1)).toBeNull();
    expect(parseBands(line, 2, 1)).toBeNull();
  });
});
