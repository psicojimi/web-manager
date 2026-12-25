import { describe, expect, it } from "vitest";
import { fitSlots, nameImage, packFile, placeModels, places, readPackFile, type FilePreset, type PresetPack } from "./presetFile";
import { buildImage, buildSector, crc32, parseFlashRead, parseImage, presetOffset, readHead, type StoredPreset } from "./presetImage";
import { checkSlotImage, slotOffset, type SlotKind } from "./slotImage";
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
  it("fills a sector with erased flash", () => {
    const b = buildSector(P);
    expect(b.length).toBe(4096);
    expect(parseImage(b)?.name).toBe(P.name);
    expect(b[4095]).toBe(255);
  });
  it("is read from the reply to flashread", () => {
    expect(parseFlashRead("flashread 4096 3 AQID", 4096, 3)).toEqual(new Uint8Array([1, 2, 3]));
    expect(parseFlashRead("flashread 4096 3 AQID", 0, 3)).toBeNull();
    expect(parseFlashRead("flashread 4096 4 AQID", 4096, 4)).toBeNull();
    expect(parseFlashRead("flashread 4096 3 AQI*", 4096, 3)).toBeNull();
  });
});

/** A slot image, as the pedal has it. */
function slotImage(kind: SlotKind, name: string, data: number[]): Uint8Array {
  const b = new Uint8Array(72 + data.length);
  const v = new DataView(b.buffer);
  b.set(new TextEncoder().encode("OSSB"));
  [1, kind === "nam" ? 1 : 2, data.length, crc32(new Uint8Array(data))].forEach((x, i) => v.setUint32(4 + 4 * i, x, true));
  b.set(new TextEncoder().encode(name), 24);
  b.set(data, 72);
  return b;
}
const SVT = slotImage("nam", "SVT-VR", [1, 2, 3, 4]);
const B15 = slotImage("nam", "B15", [5, 6, 7, 8]);
const CAB = slotImage("ir", "8x10", [9, 9, 9, 9]);
const headOf = (kind: SlotKind, b: Uint8Array) => checkSlotImage(kind, b)!;

describe("a slot's image", () => {
  it("is where the pedal keeps it", () => {
    expect([1, 10, 11, 50, 51].map((n) => slotOffset("nam", n))).toEqual([0xee0000, 0xf04000, 0x200000, 0x29c000, 0x430000]);
    expect([10, 11, 51].map((n) => slotOffset("ir", n))).toEqual([0xf50000, 0x2a0000, 0x4f8000]);
  });
  it("is checked", () => {
    expect(headOf("nam", SVT)).toMatchObject({ name: "SVT-VR", length: 4 });
    expect(checkSlotImage("ir", SVT)).toBeNull();
    expect(checkSlotImage("nam", SVT.map((x, i) => (i === 73 ? 0 : x)))).toBeNull();
  });
});

describe("preset files", () => {
  const one = (name: string, number: number | null, slots: FilePreset["slots"] = {}): FilePreset => ({ ...P, name, number, slots });
  const pack = (presets: FilePreset[], images: PresetPack["images"] = new Map()): PresetPack => ({ exported: "2026-12-25T15:00:00.000Z", firmware: "1.2.2", presets, images });
  const models = () => {
    const images = new Map<string, Uint8Array>();
    const add = (kind: SlotKind, b: Uint8Array) => nameImage(images, kind, headOf(kind, b), b, false);
    return { images, svt: add("nam", SVT), b15: add("nam", B15), cab: add("ir", CAB), again: add("nam", SVT) };
  };
  it("come back as they were, with their models once each", async () => {
    const { images, svt, b15, cab, again } = models();
    expect([again, images.size]).toEqual([svt, 3]);
    const p = pack([one("A", 3, { nam: { slot: 4, name: "SVT-VR", file: svt }, ir: { slot: 1, name: "8x10", file: cab } }), one("B", 4, { nam: { slot: 5, name: "B15", file: b15 } })], images);
    expect(await readPackFile(packFile(p))).toEqual(p);
    const single = new Map([["nam.osslot", SVT]]);
    const q = pack([one("A", 3, { nam: { slot: 4, name: "SVT-VR", file: "nam.osslot" } })], single);
    expect(await readPackFile(packFile(q))).toEqual(q);
    expect(nameImage(single, "nam", headOf("nam", B15), B15, true)).toBe("nam2.osslot");
  });
  it("from before, with the names only", async () => {
    const p = pack([one("A", 3, { nam: { slot: 4, name: "SVT" } })]);
    expect(await readPackFile(packFile(p))).toEqual(p);
  });
  it("say what is wrong", async () => {
    await expect(readPackFile(new Uint8Array([1, 2, 3]))).rejects.toThrow("isn't a preset file");
    await expect(readPackFile(packFile(pack([{ ...one("A", 1), values: [["amp in", 1]] }])))).rejects.toThrow("damaged");
    const b = packFile(pack([one("A", 3, { nam: { slot: 4, name: "SVT-VR", file: "nam.osslot" } })], new Map([["nam.osslot", SVT]])));
    const at = b.findIndex((_, i) => SVT.every((x, j) => b[i + j] === x));
    b[at + 73] ^= 1;
    await expect(readPackFile(b)).rejects.toThrow("SVT-VR");
  });
  it("use a model the pedal has, or an empty slot", () => {
    const { images, svt, b15, cab } = models();
    const p: FilePreset = { ...one("A", 1, { nam: { slot: 4, name: "SVT-VR", file: svt }, ir: { slot: 1, name: "8x10", file: cab }, nam2: { slot: 9, name: "B15", file: b15 } }), values: [["amp_model", 3], ["2amp_model", 3], ["3amp_model", 7], ["amp2_model", 8]] };
    const heads = { nam: [null, headOf("nam", SVT), null], ir: [{ crc: -1, length: -1 }, null] };
    const got = placeModels([p], images, heads);
    expect([...got.models.values()].map((m) => [m.name, m.slot, m.there])).toEqual([["SVT-VR", 2, true], ["8x10", 2, false], ["B15", 1, false]]);
    expect(fitSlots(p, got.models, { nam: [], ir: [] })).toEqual({ missing: [], preset: { name: "A", values: [["amp_model", 1], ["2amp_model", 1], ["3amp_model", 7], ["amp2_model", 0], ["cab_ir", 1]] } });
    expect(placeModels([p], images, { nam: [headOf("nam", SVT)], ir: [null] }).left).toEqual(["B15"]);
  });
  it("without the models, find them on this pedal by their names", () => {
    const p = one("A", 1, { nam: { slot: 4, name: "SVT-VR" }, ir: { slot: 1, name: "8x10" } });
    const { preset, missing } = fitSlots(p, new Map(), { nam: ["B15", "SVT-VR"], ir: ["4x10"] });
    expect(new Map(preset.values).get("amp_model")).toBe(1);
    expect(missing).toEqual(["8x10"]);
  });
  it("go to empty places only", () => {
    expect(places([one("A", 2), one("B", 1), one("C", null), one("D", 9)], ["x", null, null, null])).toEqual([2, 3, 4, 9]);
    expect(places([one("A", 1)], ["x"])).toEqual([null]);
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
