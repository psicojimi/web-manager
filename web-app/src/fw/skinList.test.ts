import { expect, it, vi } from "vitest";
import { keptSkin, recheckSkins, wantSkin } from "./fwSkin";

it("drops a skin asked for before the list changed", async () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  let answer!: (l: string[]) => void;
  wantSkin("new.fx", "3", () => new Promise((r) => (answer = r)));
  recheckSkins();
  answer(["fxskin 3 sum=1 skin=- art=-"]);
  await new Promise((r) => setTimeout(r, 0));
  expect(keptSkin("new.fx")).toBeUndefined();
});
