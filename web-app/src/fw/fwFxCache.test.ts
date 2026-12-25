import { describe, expect, it } from "vitest";
import { fxSum, nextStep } from "./fwFxCache";

const line = (i: number, id: string, where = "factory", ver = 1) =>
  `fxinfo i=${i} num=${8388608 + id.length * 7919 + id.charCodeAt(0) * 131 + id.charCodeAt(id.length - 1)} val=${i} kind=1 flags=0 ver=${ver} where=${where} size=4096 cost=2700 id=${id} name=${id}%20FX author=Open%20Stomp knobs=2 k0=Gain,0.000,1.000,0.550,1,0, k1=Mode,0.000,2.000,1.000,8,0,A;B%2FC;D`;
const place = (list: string[]) => list.map((l, i) => l.replace(/ i=\d+/, ` i=${i}`));
const factory = Array.from({ length: 34 }, (_, i) => line(i, `f${i}x`));
const installed = Array.from({ length: 30 }, (_, i) => line(34 + i, `u${i}y`, "installed"));
const old = [...factory, ...installed];

/** Plays the pedal: how many modules it was asked for before the list was right. */
function run(want: string[], kept: string[] | null, sum = fxSum(want)!) {
  const read: (string | null)[] = new Array(want.length).fill(null);
  const asked: number[] = [];
  for (;;) {
    const step = nextStep(read, sum, want.filter((l) => l.includes("where=installed")).length, kept);
    if ("done" in step) return { asked, list: step.done };
    expect(read[step.next]).toBeNull();
    asked.push(step.next);
    read[step.next] = want[step.next];
  }
}

describe("fxSum", () => {
  it("is the firmware's checksum (commands.h fx_sum, built with gcc)", () => {
    expect(fxSum([line(0, "f0x"), line(1, "u1y", "installed", 3)])).toBe("3117227001");
  });
  it("is null for a line it can't read", () => {
    expect(fxSum(["fxinfo i=0 num=1"])).toBeNull();
  });
});

describe("nextStep", () => {
  it("reads everything without a kept list, the installed ones first", () => {
    const { asked, list } = run(old, null);
    expect(list).toEqual(old);
    expect(asked.slice(0, 30)).toEqual(installed.map((_, i) => 34 + i));
    expect(asked.length).toBe(64);
  });
  it("reads nothing when nothing changed", () => {
    expect(run(old, old).asked).toEqual([]);
  });
  it("reads a few after an install, wherever it went", () => {
    for (const at of [34, 41, 50, 64]) {
      const want = place([...old.slice(0, at), line(0, "new1", "installed"), ...old.slice(at)]);
      const { asked, list } = run(want, old);
      expect(list).toEqual(want);
      expect(asked.length).toBeLessThanOrEqual(8);
    }
  });
  it("reads a few after a delete", () => {
    const want = place(old.filter((_, i) => i !== 45));
    const { asked, list } = run(want, old);
    expect(list).toEqual(want);
    expect(asked.length).toBeLessThanOrEqual(8);
  });
  it("finds a hidden factory module by the sum alone", () => {
    const want = old.map((l, i) => (i === 7 ? old[7].replace("where=factory", "where=hidden") : l));
    expect(run(want, old)).toEqual({ asked: [], list: want });
  });
  it("gets an updated module that moved, and never a wrong list", () => {
    const want = place([...old.slice(0, 40), ...old.slice(41, 60), line(0, "u6y", "installed", 2), ...old.slice(60)]);
    const { asked, list } = run(want, old);
    expect(list).toEqual(want);
    expect(asked.length).toBeLessThan(40);
  });
  it("reads them all if the checksum never matches", () => {
    const want = old.map((l, i) => (i === 3 ? line(3, "other") : l));
    expect(run(want, old, "1").list).toEqual(want);
  });
});
