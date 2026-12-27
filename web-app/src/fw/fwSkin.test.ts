import { expect, test } from "vitest";
import { parseSkinReply } from "./fwSkin";

test("fxskin replies", () => {
  expect(parseSkinReply("fxskin 3 sum=12 skin=- art=abcd", "3")).toEqual({ sum: "12", skin: "", art: "abcd" });
  const kept = { sum: "12", skin: "", art: "abcd" };
  expect(parseSkinReply("fxskin 3 sum=12 same", "3", kept)).toBe(kept);
  expect(parseSkinReply("fxskin 4 sum=12 same", "3", kept)).toBeNull();
  expect(parseSkinReply("err fxskin", "3")).toBeNull();
});
