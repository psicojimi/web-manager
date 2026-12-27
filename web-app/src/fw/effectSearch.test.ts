import { describe, expect, it } from "vitest";
import { searchEffects } from "./effectSearch";

const items = [
  { label: "Screamer", words: ["Tube Screamer, TS-808, overdrive"] },
  { label: "Big Fuzz", words: [] },
  { label: "Velvet", words: ["Big Muff, fuzz", "Distorsión"] },
  { label: "Chorus" },
];
const find = (q: string) => searchEffects(items, q).map((i) => i.label);

describe("searchEffects", () => {
  it("finds by name, cloned pedal and style, names first", () => {
    expect(find("fuzz")).toEqual(["Big Fuzz", "Velvet"]);
    expect(find("ts808")).toEqual(["Screamer"]);
    expect(find("tube screamer")).toEqual(["Screamer"]);
    expect(find("distorsion muff")).toEqual(["Velvet"]);
    expect(find("chor")).toEqual(["Chorus"]);
  });
  it("lists everything for an empty query, nothing for no match", () => {
    expect(find("  ")).toHaveLength(4);
    expect(find("zzz")).toEqual([]);
  });
});
