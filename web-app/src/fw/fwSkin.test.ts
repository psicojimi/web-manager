import { expect, test } from "vitest";
import { parseSkinReply } from "./fwSkin";

test("fxskin replies", () => {
  expect(parseSkinReply("fxskin 3 sum=2166136261 skin=- art=-", "3")).toEqual({ sum: "2166136261", skin: "", art: "" });
  const kept = { sum: "2166136261", skin: "", art: "" };
  expect(parseSkinReply("fxskin 3 sum=2166136261 same", "3", kept)).toBe(kept);
  expect(parseSkinReply("fxskin 4 sum=2166136261 same", "3", kept)).toBeNull();
  expect(parseSkinReply("err fxskin", "3")).toBeNull();
  // bytes lost or added on the way
  expect(parseSkinReply("fxskin 3 sum=2166136261 skin=- art=abcd", "3")).toBeNull();
});
