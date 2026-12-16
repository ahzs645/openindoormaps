import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { Color } from "three";
import { decodeScene } from "../../app/campus-map/scene-data";

test("The campus overview keeps all five storey tints without overlapping walls", () => {
  const bytes = readFileSync(
    new URL("../../app/campus-map/scene/campus.bin", import.meta.url),
  );
  const { positions, colors, indices } = decodeScene(gunzipSync(bytes));
  // The public silhouette uses schematic 3.5 m tiers from basement to roof.
  const palette = ["#8ca7ba", "#a4bbc9", "#b3cbd6", "#c6dbe1", "#d5e5e7"];
  const roofs = palette.map((c) => new Color(c).getHex());
  const walls = palette.map((c) => new Color(c).multiplyScalar(0.68).getHex());
  const seen = new Set<number>();
  const sides = new Set<string>();
  for (let i = 0; i < indices.length; i += 3) {
    const offsets = [...indices.subarray(i, i + 3)].map((j) => j * 3);
    const heights = offsets.map((j) => positions[j + 1]);
    const top = Math.max(...heights);
    const base = Math.min(...heights);
    const tier = top / 3.5 - 1;
    const vertical = top !== base;
    if (vertical) {
      assert.equal(top - base, 3.5, "Wall crosses a storey boundary");
      assert.equal(new Set(offsets).size, 3, "Collapsed wall edge");
      const key = offsets
        .map((j) => positions.subarray(j, j + 3).join(","))
        .sort()
        .join(";");
      assert.ok(!sides.has(key), "Duplicate wall triangle");
      sides.add(key);
    }
    for (const j of offsets) {
      const rgb = (colors[j] << 16) | (colors[j + 1] << 8) | colors[j + 2];
      assert.equal(rgb, vertical ? walls[tier] : roofs[tier]);
      seen.add(rgb);
    }
  }
  assert.deepEqual(seen, new Set([...roofs, ...walls]));
});
