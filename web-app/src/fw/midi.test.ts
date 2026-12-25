import { describe, expect, it } from "vitest";
import { ACT, actGroups, blockTarget, conflictOf, controlOf, isFull, newAssign, parseCc, parseMa, parseState, percentText, planOf, type Assign, type Msg } from "./midi";
import { instNames } from "./fwParams";

const cc = (num: number, ch = 0): Msg => ({ kind: "cc", num, ch });
const none = () => null;

describe("MIDI assignments", () => {
  it("reads the pedal's lists, without the expression pedals' entries", () => {
    const list = parseCc("cc n=2/1 g,20,delay_mix,0,100,0,3,1 g,130,volume,0,100,0,0,1 p,21,amp_in,80,20,5,0,0")!;
    expect(list.map((a) => [a.pre, a.to, a.msg.num, a.from, a.till, a.pin, a.live])).toEqual([
      [false, { key: "delay_mix" }, 20, 0, 100, 3, true],
      [true, { key: "amp_in" }, 21, 80, 20, 0, false],
    ]);
    expect(parseMa("ma n=1/0 g,13,note,40,2,0")).toMatchObject([{ to: { act: 13 }, msg: { kind: "note", num: 40, ch: 2 }, held: false }]);
    expect(parseMa("? ma")).toBeNull();
    expect(parseState("ma state on last=cc,45,3,5 got=cc,45,3")).toEqual({ on: true, last: cc(45, 3), value: 5, got: cc(45, 3) });
    expect(parseState("ma state on")).toEqual({ on: true, last: null, value: 0, got: null });
  });

  it("sends only what changed, and undoes it", () => {
    const a: Assign = { ...newAssign({ key: "delay_mix" }, cc(20, 1), 0), pin: 3 };
    const b = newAssign({ act: ACT.tuner }, { kind: "note", num: 60, ch: 2 }, 0);
    expect(planOf([], [a, b])).toEqual(["cc set g 20 delay_mix 0 100 0 3", "ma set g 100 note 60 2 0"]);
    expect(planOf([a, b], [{ ...a, from: 30 }, b])).toEqual(["cc set g 20 delay_mix 30 100 0 3"]);
    expect(planOf([a, b], [{ ...a, msg: cc(21) }])).toEqual(["cc del g 20 delay_mix live", "ma del g 100 note 60 2", "cc set g 21 delay_mix 0 100 0 3"]);
    expect(planOf([a, b], [a, b])).toEqual([]);
  });

  it("a new control is tied to its effect, and hears the pedal's channel unless it came on another", () => {
    expect(newAssign({ key: "delay_mix" }, cc(20, 4), 0)).toMatchObject({ pin: -1, msg: cc(20, 0) });
    expect(newAssign({ key: "delay_mix" }, cc(20, 4), 4).msg.ch).toBe(0);
    expect(newAssign({ key: "delay_mix" }, cc(20, 4), 2).msg.ch).toBe(4);
    expect(newAssign({ act: 13 }, cc(20, 4), 4).msg.ch).toBe(4);
  });

  it("warns of a message in use; no CC has a job of its own, a program change has its preset", () => {
    const a = newAssign({ key: "delay_mix" }, cc(20), 0);
    const nameOf = () => "Delay: Mix";
    expect(conflictOf([a], { act: 13 }, cc(20, 1), 0, nameOf)).toEqual({ names: ["Delay: Mix"], others: [a] });
    expect(conflictOf([{ ...a, live: false }], { act: 13 }, cc(20, 1), 0, nameOf)).toBeNull();
    for (let n = 0; n < 128; n++) expect(conflictOf([], { act: 13 }, cc(n, 1), 0, nameOf)).toBeNull();
    expect(conflictOf([], { act: 13 }, { kind: "pc", num: 5, ch: 1 }, 1, nameOf)?.names).toEqual(["Preset 5"]);
    expect(isFull(Array(32).fill(a), { key: "amp_in" }, false)).toBe(true);
    expect(isFull(Array(32).fill(a), { act: 13 }, false)).toBe(false);
  });

  it("names the actions and the controls", () => {
    const names = instNames(["delay", "delay2", "ampsim"]);
    expect(blockTarget("delay", names.delay)).toEqual({ act: 8 });
    expect(blockTarget("ampsim", names.ampsim)).toEqual({ act: 37 });
    expect(blockTarget("amp2", "NAM 2")).toEqual({ key: "amp2" });
    const groups = actGroups(["delay", "delay2", "ampsim"], names, []);
    expect(groups.map((g) => g.title)).toEqual(["Scenes", "Presets", "Tools", "Looper", "Blocks"]);
    expect(groups[2].acts).toContain(ACT.home);
    const type = () => 0;
    const c = controlOf("amp_in", 0, type, none);
    expect(c).toMatchObject({ block: "amp", label: "Input" });
    expect(percentText(c.param, 0)).toBe("-24 dB");
    expect(controlOf("ampsim_k12", 0, type, none)).toMatchObject({ block: "ampsim", label: "Knob 13" });
    expect(controlOf("wah_k4", 0, type, none)).toMatchObject({ block: "wah", label: "Knob 5" });
  });
});
