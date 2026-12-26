import { describe, expect, it } from "vitest";
import { applyDesc, BASELINE_ITEMS, descSum, fnv, readDesc } from "./desc";
import { OD_TYPES, SETTINGS_GROUPS } from "./fwParams";

const find = (key: string) => SETTINGS_GROUPS.flatMap((g) => g.settings).find((s) => s.key === key);

describe("desc", () => {
  it("applies only what differs, and takes it back", () => {
    const before = JSON.stringify([SETTINGS_GROUPS, OD_TYPES]);
    applyDesc(BASELINE_ITEMS);
    expect(JSON.stringify([SETTINGS_GROUPS, OD_TYPES])).toBe(before);
    applyDesc([...BASELINE_ITEMS, "s,newone,0,1,1,6,Fun,New%20Thing,Helps,"]);
    expect(find("newone")?.label).toBe("New thing");
    applyDesc(null);
    expect(JSON.stringify([SETTINGS_GROUPS, OD_TYPES])).toBe(before);
  });

  it("reads only the items it does not know", async () => {
    const next = [...BASELINE_ITEMS, "s,newone,0,1"];
    const asked: string[] = [];
    const ask = async (line: string) => {
      asked.push(line);
      if (line === "desc") return [`desc n=${next.length} sum=${descSum(next)}`];
      if (line === "desc sums") return [`desc sums=${next.map((i) => fnv(i).toString(16).padStart(8, "0")).join("")}`];
      return [`desc i=${next.length - 1} j=${next.length} s,newone,0,1`];
    };
    expect(await readDesc(ask, [BASELINE_ITEMS], () => true)).toEqual(next);
    expect(asked).toEqual(["desc", "desc sums", `desc ${next.length - 1} ${next.length}`]);
  });
});
