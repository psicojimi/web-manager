import { describe, expect, it } from "vitest";
import { NUM_BASE, typeChoicesForBlock, type FxModuleInfo } from "./fwFx";

const gate: FxModuleInfo = { index: 0, num: NUM_BASE + 1, val: NUM_BASE + 1, kindNum: 0, place: "installed", name: "Tight Gate", knobs: [], raw: "" };

describe("the Gate's Type list", () => {
  it("keeps the firmware's own Noise Gate once a gate module is installed", () => {
    for (const loaded of [true, false])
      expect(typeChoicesForBlock("gate", ["Noise Gate"], [gate], 0, loaded).map((c) => [c.value, c.label, !!c.missing])).toEqual([
        [0, "Noise Gate", false],
        [NUM_BASE + 1, "Tight Gate", false],
      ]);
  });
});
