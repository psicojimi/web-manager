import { expect, test } from "vitest";
import golden from "./pedal.golden.json";
import { parseArt, parseSkin, renderPedal } from "./pedal";

const hash = (px: Uint8ClampedArray) => px.reduce((h, v) => Math.imul(h ^ v, 16777619) >>> 0, 2166136261);

// The hashes are of renders that matched the firmware's draw_pedal pixel by pixel.
test.each(golden)("$id compact=$compact draws as the pedal does", ({ sha, skin, art, ...look }) => {
  const px = renderPedal({ ...look, skin: skin ? parseSkin(skin) : null, art: art ? parseArt(art) : null });
  expect(hash(px)).toBe(sha);
});
