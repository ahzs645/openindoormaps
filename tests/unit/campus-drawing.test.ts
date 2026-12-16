import assert from "node:assert/strict";
import { test } from "node:test";
import clip, { type MultiPolygon, type Pair } from "polygon-clipping";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  referencePoint,
  isPathway,
  landingReferences,
  markerKind,
  exposedTiers,
  triangles,
} from "../../scripts/indoor/campus-drawing";
import { createHash } from "node:crypto";
import type { IndoorRecord } from "../../app/indoor-project/contract";
import reviewed from "../fixtures/campus-pathways.json";
import {
  decodeScene,
  type Label,
  type SceneData,
} from "../../app/campus-map/scene-data";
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

test("Drawing references locate numbers without replacing native floors", () => {
  const hole = rectangle(1, 1, 4, 5);
  const face: MultiPolygon = [[rectangle(0, 0, 20, 10), hole]];
  const original = structuredClone(face);
  assert.deepEqual(referencePoint(face, [rectangle(13, 2, 23, 8)]), [16.5, 5]);
  assert.equal(referencePoint(face, [hole]), undefined);
  assert.deepEqual(face, original);
  const points: Pair[] = [];
  triangles(face, (p) => points.push(p));
  let area = 0;
  for (let i = 0; i < points.length; i += 3) {
    const [[x, y], [u, v], [s, t]] = points.slice(i, i + 3);
    area += Math.abs((u - x) * (t - y) - (v - y) * (s - x)) / 2;
  }
  assert.equal(area, 188);
});

const record: IndoorRecord = {
  key: "ref",
  number: "A",
  building: "test",
  name: "Bookstore",
  levelId: 3,
  elevationFeet: 0,
  elevationEvidence: "test",
  surfaceId: "face",
  circulation: false,
  stair: false,
  walkable: true,
  access: "public",
  confidence: 1,
  ringsFeet: [],
  properties: {},
};
test("Reviewed use takes precedence over names and generic circulation flags", () => {
  const review = (kind: string) => ({
    spaceUse: { kind, evidence: "user-reported" },
  });
  assert.equal(markerKind(record), "retail");
  assert.equal(markerKind({ ...record, name: "Food Pick Up" }), "dining");
  for (const kind of ["hallway", "atrium"]) {
    const ref = { ...record, properties: review(kind) };
    assert.equal(isPathway(ref), true);
    assert.equal(markerKind(ref), undefined);
  }
  assert.equal(
    isPathway({
      ...record,
      name: "Vestibule",
      circulation: true,
      properties: review("room"),
    }),
    false,
  );
  for (const overrides of [
    { access: "staff" as const },
    { walkable: false },
    { stair: true },
  ]) {
    assert.equal(
      isPathway({ ...record, circulation: true, ...overrides }),
      false,
    );
    assert.equal(markerKind({ ...record, ...overrides }), undefined);
  }
});

test("A landing can locate a corridor only by exact level and shared arrival", () => {
  const ref = { ...record, circulation: true, arrivalNodeId: "lower" };
  const owner = {
    ...ref,
    key: "landing",
    number: "",
    properties: { generatedLanding: true },
  };
  const matches = landingReferences([ref, owner], new Set([owner.key]));
  assert.deepEqual(matches(owner), [ref]);
  assert.deepEqual(matches({ ...owner, arrivalNodeId: "upper" }), []);
  assert.deepEqual(matches({ ...owner, levelId: 4 }), []);
  assert.deepEqual(matches({ ...owner, access: "staff" }), []);
  assert.deepEqual(matches({ ...owner, properties: {} }), []);
  assert.deepEqual(landingReferences([ref], new Set([ref.key]))(owner), []);
});

// Compare expanded triangles against the native-wall drawings at 668b14c.
// Ignore vertex sharing, draw order, colours and labels. These hashes are
// independent of the exporter and must never be refreshed automatically.
function geometryDigest({ positions, indices }: SceneData) {
  const mm = Int32Array.from(positions, (x) => Math.round(x * 1000));
  const starts = Array.from({ length: indices.length / 3 }, (_, i) => 3 * i);
  starts.sort((i, j) => {
    for (let a = 0; a < 3; a++) {
      const u = indices[i + a] * 3,
        v = indices[j + a] * 3;
      for (let k = 0; k < 3; k++) {
        const diff = mm[u + k] - mm[v + k];
        if (diff) return diff;
      }
    }
    return 0;
  });
  const bytes = Buffer.alloc(indices.length * 12);
  let offset = 0;
  for (const start of starts) {
    for (let a = start; a < start + 3; a++) {
      const u = indices[a] * 3;
      for (let k = 0; k < 3; k++)
        offset = bytes.writeInt32LE(mm[u + k], offset);
    }
  }
  return createHash("sha256").update(bytes).digest("hex");
}

// Inspect triangles at the displayed point and elevation. A neutral legend
// or an unused palette entry alone cannot prove that the pathway is clear.
function floorColors(scene: SceneData, label: Label) {
  const { colors, indices, common, positions } = scene;
  const [, x, y, z] = label;
  const hits = new Set<number>();
  const mm = (k: number) => Math.round(positions[k] * 1000);
  const side = (s: number, t: number) =>
    (mm(t) - mm(s)) * (z - mm(s + 2)) - (mm(t + 2) - mm(s + 2)) * (x - mm(s));
  for (let i = 0; i < common; i += 3) {
    const a = indices[i] * 3,
      b = indices[i + 1] * 3,
      c = indices[i + 2] * 3;
    if (mm(a + 1) !== y || mm(b + 1) !== y || mm(c + 1) !== y) continue;
    const u = side(a, b),
      v = side(b, c),
      w = side(c, a);
    if (u + v + w === 0 || (Math.min(u, v, w) < 0 && Math.max(u, v, w) > 0))
      continue;
    for (const k of [a, b, c])
      hits.add((colors[k] << 16) | (colors[k + 1] << 8) | colors[k + 2]);
  }
  return [...hits];
}

for (const [id, expected] of Object.entries(reviewed)) {
  test(
    "Native geometry and numbered pathways stay intact on floor " + id,
    () => {
      const bytes = readFileSync(
        new URL("../../app/campus-map/scene/" + id + ".bin", import.meta.url),
      );
      const scene = decodeScene(gunzipSync(bytes));
      const labels = new Map(scene.labels.map((label) => [label[0], label]));
      assert.equal(labels.size, scene.labels.length, "Duplicate place numbers");
      const paths = expected.pathways.split(" ");
      for (const n of [
        ...paths,
        ...expected.otherOpenAreas.split(" ").filter(Boolean),
      ]) {
        const label = labels.get(n);
        assert.ok(label, "Missing reference " + n);
        assert.deepEqual(
          floorColors(scene, label),
          [0xff_ff_ff],
          "Unexpected floor colour at " + n,
        );
      }
      for (const tag of manifest.markers.filter((t) => t.floor === id)) {
        assert.ok(
          !paths.includes(tag.number),
          "Coloured pathway marker " + tag.number,
        );
      }
      assert.equal(
        geometryDigest(scene),
        expected.nativeGeometry,
        "Review the native floor and wall changes before replacing the reference",
      );
    },
  );
}

test("The store and dining destinations keep marker colours only", () => {
  assert.deepEqual(
    Object.fromEntries(manifest.markers.map((t) => [t.number, t.kind])),
    {
      "07-240": "retail",
      "07-301": "dining",
      "07-312": "dining",
    },
  );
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
