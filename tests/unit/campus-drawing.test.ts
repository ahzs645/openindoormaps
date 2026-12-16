import assert from "node:assert/strict";
import { test } from "node:test";
import clip, { type MultiPolygon, type Pair } from "polygon-clipping";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  clippedZone,
  displayZone,
  exposedTiers,
  triangles,
} from "../../scripts/indoor/campus-drawing";
import { decodeScene } from "../../app/campus-map/scene-data";
import manifest from "../../app/campus-map/scene/scene.json";

function rectangle(a: number, b: number, c: number, d: number): Pair[] {
  return [
    [a, b],
    [c, b],
    [c, d],
    [a, d],
    [a, b],
  ];
}

test("The overview has a single skin with no internal roofs or filled courtyard", () => {
  const hole = rectangle(4, 4, 6, 6);
  const lower = [[rectangle(0, 0, 12, 12), hole]];
  const upper = [[rectangle(0, 0, 8, 10), hole], [rectangle(15, 15, 17, 17)]];
  const [top, base] = exposedTiers([
    { height: 4, parts: lower },
    { height: 8, parts: upper },
  ]);
  assert.equal(top.base, base.height);
  assert.equal(base.base, 0);
  assert.deepEqual(clip.intersection(top.roofs, base.roofs), []);
  assert.deepEqual(clip.xor(base.outline, clip.union(lower, upper)), []);
  assert.deepEqual(clip.intersection(base.outline, [hole]), []);
  assert.deepEqual(
    clip.xor(base.outline, clip.union(top.roofs, base.roofs)),
    [],
  );
});

test("A shared face is partitioned without filling holes, duplicating paint or hiding corridors", () => {
  const opening = rectangle(1, 1, 4, 5);
  const face: MultiPolygon = [[rectangle(0, 0, 20, 10), opening]];
  const store = [rectangle(-5, -5, 10, 15)],
    dining = [rectangle(8, 0, 15, 15)];
  const a = clippedZone(face, store, [])!;
  const b = clippedZone(face, dining, [store])!;
  const rest = clip.difference(face, store, dining);
  assert.deepEqual(clip.intersection(a.pieces, b.pieces), []);
  assert.deepEqual(clip.intersection(a.pieces, [opening]), []);
  assert.deepEqual(clip.xor(face, clip.union(rest, a.pieces, b.pieces)), []);
  assert.equal(clippedZone(face, [opening], []), undefined);
  const points: Pair[] = [];
  triangles(a.pieces, (p) => points.push(p));
  let area = 0;
  for (let i = 0; i < points.length; i += 3) {
    const [[x, y], [u, v], [s, t]] = points.slice(i, i + 3);
    area += Math.abs((u - x) * (t - y) - (v - y) * (s - x)) / 2;
  }
  assert.equal(area, 88);
  assert.equal(displayZone("Corridor"), undefined);
  assert.equal(displayZone("Library Services Desk"), "learning");
  assert.equal(displayZone("Lower Dining Hall"), displayZone("Food Pick Up"));
  assert.equal(displayZone("Multi Purpose Lounge"), "shared");
  assert.equal(displayZone("Bookstore"), "retail");
  assert.equal(displayZone("Vestibule"), "entrance");
});

test("The exported floor shows named areas on their own flat colour", () => {
  const bytes = readFileSync(
    new URL("../../app/campus-map/scene/1.bin", import.meta.url),
  );
  const { labels, colors, positions, indices, common } = decodeScene(
    gunzipSync(bytes),
  );
  const get = (label: string) => {
    const [, x, y, z] = labels.find((p) => p[0] === label)!;
    const hits = new Set<number>();
    for (let i = 0; i < common; i += 3) {
      const a = indices[i] * 3,
        b = indices[i + 1] * 3,
        c = indices[i + 2] * 3;
      if ([a, b, c].some((k) => Math.round(positions[k + 1] * 1000) !== y))
        continue;
      const side = (s: number, t: number) =>
        (positions[t] - positions[s]) * (z / 1000 - positions[s + 2]) -
        (positions[t + 2] - positions[s + 2]) * (x / 1000 - positions[s]);
      const sides = [side(a, b), side(b, c), side(c, a)];
      if (
        Math.max(...sides) - Math.min(...sides) > 1e-8 &&
        (Math.min(...sides) >= 0 || Math.max(...sides) <= 0)
      )
        hits.add((colors[a] << 16) | (colors[a + 1] << 8) | colors[a + 2]);
    }
    return [...hits];
  };
  const cases = {
    retail: ["07-240"],
    dining: ["07-301", "07-312"],
    entrance: ["07-302"],
    shared: ["05-140", "07-178", "09-218", "10-1312"],
    learning: ["05-136", "09-220"],
  };
  for (const [kind, rooms] of Object.entries(cases))
    for (const room of rooms) {
      const color = manifest.colors[kind as keyof typeof cases];
      assert.deepEqual(get(room), [Number.parseInt(color.slice(1), 16)], room);
    }
});

test("Repeated room numbers are resolved to the stop used for the displayed area", () => {
  const choices = JSON.parse(
    readFileSync(
      new URL("../../app/campus-map/scene/places.json", import.meta.url),
      "utf8",
    ),
  ) as { number: string; floor: string; key: string }[];
  const targets = manifest.duplicateTargets;
  for (const hit of targets)
    assert.ok(
      choices.some(
        (p) =>
          p.key === hit.key && p.number === hit.number && p.floor === hit.floor,
      ),
    );
  const plaza = targets.find((t) => t.number === "07-203" && t.floor === "1");
  assert.equal(plaza?.key, "rm-311-935a520f9690");
});
