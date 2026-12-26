import { expect, test } from "vitest";
import { findSlot, parseFolders } from "./folders";

test("folders reply", () => {
  const f = parseFolders(["folder 0 1-4,_2,7-8 General", "folder 1 202,201 My Gig", "folder 2 - Empty one", "ok folders"])!;
  expect(f.map((x) => x.name)).toEqual(["General", "My Gig", "Empty one"]);
  expect(f[0].places).toEqual([1, 2, 3, 4, null, null, 7, 8]);
  expect(f[2].places).toEqual([]);
  expect(findSlot(f, 201)).toEqual({ folder: 1, place: 1 });
  expect(parseFolders(["? help"])).toBeNull();
});
