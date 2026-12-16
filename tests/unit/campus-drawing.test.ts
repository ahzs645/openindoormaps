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
import {
  atlasRoomFaces,
  atlasRoomPaint,
  tintTriangles,
  theatrePlatform,
  matchingRoomPoint,
} from "../../scripts/indoor/campus-atlas-rooms";
import { theatreTreads } from "../../scripts/indoor/campus-seating";
import { CAMPUS_SOURCE } from "../../app/indoor-project/campus-link";
import atlas from "../../app/campus-map/manifest.json";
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

// Compare expanded triangles after removing unsupported exterior bands.
// Ignore vertex sharing, draw order, colours and labels. These hashes are
// independent of the exporter and must never be refreshed automatically.
function geometryDigest({
  positions,
  indices,
}: Pick<SceneData, "positions" | "indices">) {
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
function floorColors(scene: SceneData, label: Label, end = scene.common) {
  const { colors, indices, positions } = scene;
  const [, x, y, z] = label;
  const hits = new Set<number>();
  const mm = (k: number) => Math.round(positions[k] * 1000);
  const side = (s: number, t: number) =>
    (mm(t) - mm(s)) * (z - mm(s + 2)) - (mm(t + 2) - mm(s + 2)) * (x - mm(s));
  for (let i = 0; i < end; i += 3) {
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
          [0xdc_eb_f2],
          "Unexpected floor colour at " + n,
        );
      }
      for (const tag of manifest.markers.filter((t) => t.floor === id)) {
        assert.ok(
          !paths.includes(tag.number),
          "Coloured pathway marker " + tag.number,
        );
      }
      // A colour split is allowed to subdivide horizontal surfaces only.
      // Compare every sloped or vertical triangle with the pre-atlas export
      // independently, including the native perimeter of a theatre recess.
      const { positions } = scene;
      const [start, end] =
        manifest.floors[id as keyof typeof manifest.floors].relief;
      assert.ok(
        start >= 0 &&
          start <= scene.common &&
          scene.common <= end &&
          end <= scene.solidEnd &&
          !(start % 3) &&
          !(end % 3),
      );
      // Compare both ranges independently. The original checksums cover
      // every native triangle, including the optional stair and wall sets.
      const indices = new Uint32Array(scene.indices.length - (end - start));
      indices.set(scene.indices.subarray(0, start));
      indices.set(scene.indices.subarray(end), start);
      assert.equal(
        geometryDigest({
          positions,
          indices: scene.indices.subarray(start, end),
        }),
        expected.reliefGeometry,
        "Review changes to the schematic room tops, sides and cutaway",
      );
      const sides: number[] = [];
      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i],
          b = indices[i + 1],
          c = indices[i + 2];
        const y = positions[3 * a + 1];
        if (y !== positions[3 * b + 1] || y !== positions[3 * c + 1])
          sides.push(a, b, c);
      }
      assert.equal(
        geometryDigest({ positions, indices: new Uint32Array(sides) }),
        expected.sideGeometry,
        "Changed a non-horizontal face",
      );
      assert.equal(
        geometryDigest({ positions, indices }),
        expected.nativeGeometry,
        "Review the native floor and wall changes before replacing the reference",
      );
    },
  );
}

test("Store and dining markers retain their established colours", () => {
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

test("Detailed 2D room evidence must identify the same level, owner and physical footprint", () => {
  const bytes = readFileSync(
    new URL("../../app/campus-map/atlas.bin", import.meta.url),
  );
  const lookup = atlasRoomFaces(bytes, atlas.asset, manifest.graph, (p) => p);
  const key = "rm-1487816-3e41f1f4120c";
  const room = lookup(key, "08-127", 1_487_816);
  assert.ok(room);
  assert.equal(lookup(key, "08-127", 311), undefined);
  assert.equal(lookup(key, "08-129", 1_487_816), undefined);
  assert.equal(lookup("rm-311-935a520f9690", "07-203", 311), undefined);
  const a = rectangle(0, 0, 20, 10);
  assert.deepEqual(matchingRoomPoint([[a]], [a]), [10, 5]);
  assert.equal(matchingRoomPoint([[a]], [rectangle(0, 0, 16, 10)]), undefined);
  assert.equal(matchingRoomPoint([[a, rectangle(2, 2, 8, 8)]], [a]), undefined);
  assert.equal(matchingRoomPoint([[a]], [rectangle(30, 0, 50, 10)]), undefined);
});

test("Classify the reviewed seating runs without hiding normal stair connections", () => {
  const tread = {
    id: "source-stair:1779473",
    stairElementId: 1_779_473,
    runElementId: 1_779_476,
    surfaceKind: "tread",
  };
  const seating = theatreTreads(CAMPUS_SOURCE, {});
  assert.ok(seating(tread));
  assert.ok(!seating({ ...tread, runElementId: 12 }));
  assert.ok(!seating({ ...tread, surfaceKind: "landing" }));
  assert.ok(
    !seating({
      ...tread,
      id: "source-stair:1779403",
      stairElementId: 1_779_403,
    }),
  );
  assert.ok(!theatreTreads({}, {})(tread));
  assert.ok(!theatreTreads(CAMPUS_SOURCE, { connector: [tread.id] })(tread));
});

const floorDrawing = (id: string) =>
  decodeScene(
    gunzipSync(
      readFileSync(
        new URL("../../app/campus-map/scene/" + id + ".bin", import.meta.url),
      ),
    ),
  );
test("The Flexiglide front separates bookstore paint from the corridor without closing it", () => {
  const scene = floorDrawing("1");
  for (const [x, z, color] of [
    [15_379, 88_785, 0xdc_eb_f2], // walking side of the opening
    [16_353, 89_516, 0xea_b9_d4], // store side
    [25_761, 95_921, 0xea_b9_d4], // further inside the store
  ]) {
    assert.deepEqual(floorColors(scene, ["07-240", x, 1025, z]), [color]);
  }
});

test("Match neighbouring atlas rooms together, keep their shared slab and respect voids", () => {
  const native = [[rectangle(0, 0, 20, 10)]];
  const left = {
    name: "Room 1",
    owners: ["one"],
    ref: "a",
    point: [5, 5] as Pair,
    rings: [rectangle(0, 0, 10, 10)],
  };
  const right = {
    name: "Room 2",
    owners: ["two"],
    ref: "b",
    point: [15, 5] as Pair,
    rings: [rectangle(10, 0, 20, 10)],
  };
  const rooms = [left, right];
  assert.equal(atlasRoomPaint(native, rooms, true)?.length, 2);
  assert.equal(atlasRoomPaint(native, [left], true), undefined);
  assert.equal(atlasRoomPaint(native, [left], false)?.length, 1);
  assert.equal(
    atlasRoomPaint(native, [left, { ...right, point: [4, 4] }], true),
    undefined,
  );
  assert.equal(
    atlasRoomPaint([[native[0][0], rectangle(3, 3, 7, 7)]], rooms, true),
    undefined,
  );
  assert.equal(
    atlasRoomPaint(
      native,
      [left, { ...right, rings: [rectangle(9, 0, 20, 10)] }],
      true,
    ),
    undefined,
  );
  const tint = tintTriangles([
    { rings: [...left.rings, rectangle(1, 1, 3, 3)], color: 1 },
  ]);
  const areas = [0, 0];
  const pts: Pair[] = [];
  tint(
    [
      [0, 0],
      [20, 0],
      [0, 10],
    ],
    0,
    (p, c) => {
      pts.push(p);
      if (pts.length === 3) {
        const [[x, y], [u, v], [a, b]] = pts;
        areas[c] += Math.abs((u - x) * (b - y) - (v - y) * (a - x)) / 2;
        pts.length = 0;
      }
    },
  );
  assert.deepEqual(areas, [29, 71]);
});

test("Theatre-side floors keep their colour while the public door approaches stay blue", () => {
  const scene = floorDrawing("1");
  for (const [x, z] of [
    [-15_543, -120_954],
    [-19_399, -134_418],
    [-21_183, -140_875],
  ]) {
    assert.deepEqual(floorColors(scene, ["support", x, 2025, z]), [0xff_ce_7c]);
  }
  for (const [x, z] of [
    [-12_841, -114_633],
    [-15_231, -122_838],
    [-18_179, -132_969],
    [-20_500, -141_227],
    [-19_956, -144_141],
  ]) {
    assert.deepEqual(floorColors(scene, ["public", x, 2025, z]), [0xdc_eb_f2]);
  }
  const floor = [[rectangle(0, 0, 200, 100)]];
  const cover = {
    key: "tier",
    footprint: floor,
    doors: [[[rectangle(100, 100, 120, 108)]]],
  };
  assert.equal(theatrePlatform(floor, [cover]), "tier");
  assert.equal(theatrePlatform(floor, [{ ...cover, doors: [] }]), undefined);
  assert.equal(
    theatrePlatform(floor, [cover, { ...cover, key: "other" }]),
    undefined,
  );
});

test("The same skywalk is painted right across all four occupied storeys", () => {
  assert.equal(manifest.pathwayColor, "#dcebf2");
  for (const id of ["1", "2", "3", "4"]) {
    const scene = floorDrawing(id);
    const [a, b] = ["000", "500"].map(
      (s) => scene.labels.find((l) => l[0] === "10-" + id + s)!,
    );
    assert.equal(a[2], b[2]);
    for (let i = 0; i <= 10; i++) {
      const x = Math.round(a[1] + ((b[1] - a[1]) * i) / 10);
      const z = Math.round(a[3] + ((b[3] - a[3]) * i) / 10);
      assert.deepEqual(
        floorColors(scene, ["crossing", x, a[2], z]),
        [0xdc_eb_f2],
        id + " at " + i,
      );
    }
  }
  assert.deepEqual(
    floorColors(floorDrawing("B"), ["basement", 11_500, 25, -173_500]),
    [],
  );
});

test("Matched destinations stand above the floor, with the original colours and correct labels", () => {
  for (const [id, cases] of [
    [
      "1",
      [
        ["07-240", 1600, 0xea_b9_d4],
        ["07-301", 1600, 0xf7_ce_a0],
        ["07-312", 1600, 0xf7_ce_a0],
        ["10-1040", 2600, 0xdc_d7_ed],
        ["10-1586", 2600, 0xbd_e5_ef],
        ["10-1590", 2600, 0xbb_a9_e6],
        ["09-218-1", 25, 0xdc_eb_f2],
        ["08-127", 2600, 0xbb_a9_e6],
        ["08-129", 2600, 0xbb_a9_e6],
        ["04-155", 1600, 0xc9_b9_ed],
        ["04-157", 1600, 0xf1_f2_f4],
        ["07-212", 1600, 0xff_ce_7c],
        ["07-238", 1600, 0xff_ce_7c],
      ],
    ],
    [
      "2",
      [
        ["06-213", 600, 0xff_ce_7c],
        ["06-205", 600, 0xff_ce_7c],
        ["06-212", 600, 0xf1_f2_f4],
      ],
    ],
    [
      "3",
      [
        ["06-350", 2300, 0xf1_f2_f4],
        ["06-354", 2300, 0xf1_f2_f4],
        ["06-370", 2300, 0xdc_d7_ed],
        ["06-372", 2300, 0xdc_d7_ed],
        ["06-376", 2300, 0xdc_d7_ed],
        ["06-388", 1725, 0xdc_eb_f2],
        ["06-390", 2300, 0xff_db_95],
        ["06-397", 2300, 0xff_db_95],
        ["04-333", 600, 0xbb_a9_e6],
        ["04-337", 600, 0xf1_f2_f4],
      ],
    ],
  ] as const) {
    const scene = floorDrawing(id);
    for (const [number, height, color] of cases) {
      const point = scene.labels.find((l) => l[0] === number);
      assert.ok(point, number);
      assert.equal(point[2], height, number);
      assert.deepEqual(
        floorColors(scene, point, scene.solidEnd),
        [color],
        number,
      );
    }
  }
});

test("Unnumbered floor at the 04–07 doors and along the 07-148 offices matches the atlas hallway", () => {
  const scene = floorDrawing("1");
  for (const [x, z] of [
    [-4983, -8745],
    [6566, 20_915],
    [7974, 25_707],
    [9358, 30_507],
  ]) {
    assert.deepEqual(floorColors(scene, ["approach", x, 1025, z]), [
      0xdc_eb_f2,
    ]);
    assert.deepEqual(floorColors(scene, ["approach", x, 1600, z]), []);
  }
  // The structural column between two approaches is outside the walking cell.
  assert.deepEqual(floorColors(scene, ["column", 7222, 1025, 23_348]), [
    0xf7_f7_f5,
  ]);
});

test("The dining display stops before the vestibule, circulation and spiral stair", () => {
  const scene = floorDrawing("1");
  for (const n of ["07-300", "07-302"]) {
    const label = scene.labels.find((p) => p[0] === n)!;
    assert.equal(label[2], 1025);
    assert.deepEqual(floorColors(scene, label), [0xdc_eb_f2]);
    assert.deepEqual(floorColors(scene, [n, label[1], 1600, label[3]]), []);
  }
  for (const n of ["07-301", "07-312"]) {
    const label = scene.labels.find((p) => p[0] === n)!;
    assert.deepEqual(floorColors(scene, [n, label[1], 1025, label[3]]), [
      0xdc_eb_f2,
    ]);
  }
});

test("The Floor 3 cutaway has no walkable surface or duplicate theatre stop", () => {
  const scene = floorDrawing("3");
  const [note] = manifest.floors["3"].notes;
  assert.equal(note.text, "Theatre below · Floor 2");
  assert.ok(!scene.labels.some((l) => l[0] === "06-213"));
  for (const height of [1705, 1725, 2300])
    assert.deepEqual(
      floorColors(scene, ["void", note.x, height, note.z], scene.solidEnd),
      [],
    );
  assert.deepEqual(
    floorColors(scene, ["below", note.x, -2975, note.z], scene.solidEnd),
    [0xe7_da_c3],
  );
  assert.deepEqual(floorColors(scene, ["below", note.x, -2975, note.z]), [
    0xe7_da_c3,
  ]);
  const floor2 = floorDrawing("2");
  const theatre = floor2.labels.find((l) => l[0] === "06-213")!;
  assert.deepEqual(floorColors(floor2, theatre), []);
  assert.deepEqual(
    floorColors(floor2, ["06-213", theatre[1], 25, theatre[3]]),
    [0xff_ce_7c],
  );
});

test("Theatre tread triangles stay optional, ordinary stairs stay in the shared mesh", () => {
  for (const [id, shared, optional] of [
    ["1", 10_046, 4120],
    ["2", 3438, 4428],
    ["3", 1632, 1616],
  ] as const) {
    const { indices, colors, common, solidEnd } = floorDrawing(id);
    const counts = [0, 0, 0];
    for (let i = 0; i < indices.length; i += 3) {
      const v = indices[i] * 3;
      const rgb = (colors[v] << 16) | (colors[v + 1] << 8) | colors[v + 2];
      if (rgb === 0xbd_d5_c9 || rgb === 0xc8_de_d2)
        counts[i < common ? 0 : i < solidEnd ? 1 : 2]++;
    }
    assert.deepEqual(counts, [shared, 0, optional], id);
  }
});

test("The empty wings by 04-245 lose their walls while the skywalk retains its facade", () => {
  // Sample in the exported local metre frame, independent of the source
  // projection, wall-support implementation and camera angle.
  function wallCount(
    scene: SceneData,
    west: number,
    east: number,
    south: number,
    north: number,
  ) {
    const { indices, colors, positions, solidEnd } = scene;
    let hits = 0;
    for (let i = 0; i < solidEnd; i += 3) {
      const a = 3 * indices[i],
        b = 3 * indices[i + 1],
        c = 3 * indices[i + 2];
      const color = (colors[a] << 16) | (colors[a + 1] << 8) | colors[a + 2];
      if (color !== 0xde_de_d9 && color !== 0xa3_a3_a0) continue;
      const x = (positions[a] + positions[b] + positions[c]) / 3;
      const y = -(positions[a + 2] + positions[b + 2] + positions[c + 2]) / 3;
      if (x > west && x < east && y > south && y < north) hits++;
    }
    return hits;
  }
  const floor = floorDrawing("2");
  assert.equal(wallCount(floor, -1, 18, -34, 8), 0);
  assert.equal(wallCount(floor, -23, -16, -79, -68), 0);
  assert.equal(wallCount(floorDrawing("3"), 2, 18, 170, 179), 100);
});

test("Reception neighbours get distinct atlas colours without new public stops", () => {
  const scene = floorDrawing("3");
  for (const [name, x, z, color] of [
    ["06-356", -32_494, 134_278, 0xa1_d9_bf],
    ["06-358", -34_840, 133_630, 0xc9_b9_ed],
    ["06-362", -35_698, 129_001, 0xf1_f2_f4],
  ] as const) {
    assert.deepEqual(floorColors(scene, [name, x, 2300, z]), [color]);
    assert.ok(!scene.labels.some((l) => l[0] === name));
  }
  const note = manifest.floors["3"].notes.find((n) => n.type === "suite")!;
  assert.equal(note.text, "NUGSS");
  assert.deepEqual(floorColors(scene, [note.text, note.x, note.y, note.z]), [
    0xdc_d7_ed,
  ]);
  assert.ok(!scene.labels.some((l) => l[0] === note.text));
});

test("The atlas passage test requires the same floor, a reviewed owner and native support", () => {
  const lookup = atlasRoomFaces(
    readFileSync(new URL("../../app/campus-map/atlas.bin", import.meta.url)),
    atlas.asset,
    manifest.graph,
    ([x, y]) => [x * 304.8, y * 304.8],
  );
  const hall = new Set(["rm-311-399064f64ec1"]);
  const face = [[rectangle(-10 * 304.8, 317 * 304.8, -8 * 304.8, 319 * 304.8)]];
  assert.equal(lookup.passage(311, face, hall), true);
  assert.equal(lookup.passage(694, face, hall), false);
  assert.equal(lookup.passage(311, face, new Set()), false);
  assert.equal(
    lookup.passage(
      311,
      [[rectangle(-25 * 304.8, 313 * 304.8, -15 * 304.8, 316 * 304.8)]],
      hall,
    ),
    false,
  );
  const cafe = lookup.diningArea()!;
  assert.equal(cafe.owners.length, 2);
  assert.equal(cafe.rings.length, 8);
});
