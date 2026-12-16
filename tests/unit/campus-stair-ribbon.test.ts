import { MeshBasicMaterial, Vector2 } from "three";
import {
  matchFloorDepth,
  resizeFloorBias,
} from "../../app/indoor-project/campus-ribbon-depth";

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  campusStairRibbon,
  stairStrokeStations,
  stairEnvelope,
} from "../../app/indoor-project/campus-stair-ribbon";
import network from "../../app/campus-map/network.json";
import type { CentralData } from "../../app/campus-map/solve";
import { routeRibbonPositions } from "../../app/indoor-project/route-ribbon";
const db = network as unknown as CentralData;
test("3D steps preserve all native centre stations, both ways, on all six walking links", () => {
  let count = 0;
  for (const edge of db.e.filter(
    (e) => e.k === "stairs" || e.k === "local-steps",
  )) {
    const points = [db.v[edge.a], ...(edge.via ?? []), db.v[edge.b]].map(
      ([x, y], i): [number, number, number] => [
        x * 0.3048,
        y * 0.3048,
        edge.z![i] * 0.3048,
      ],
    );
    const src = structuredClone(points);
    const guide = stairStrokeStations(points);
    assert.deepEqual(
      stairStrokeStations(points.slice().reverse()),
      guide.slice().reverse(),
    );
    assert.deepEqual(points, src);
    let place = 0;
    for (const p of points) {
      place = guide.indexOf(p, place);
      assert.ok(place >= 0);
    }
    assert.deepEqual(guide[0], points[0]);
    assert.deepEqual(guide.at(-1), points.at(-1));
    const cap = stairEnvelope(points);
    assert.deepEqual(cap, stairEnvelope(points.slice().reverse()).reverse());
    assert.equal(cap.length, guide.length);
    assert.deepEqual(cap[0], points[0]);
    assert.deepEqual(cap.at(-1), points.at(-1));
    for (const [index, p] of cap.entries()) {
      assert.equal(p[0], guide[index][0]);
      assert.equal(p[1], guide[index][1]);
      assert.ok(p[2] >= guide[index][2] && p[2] - guide[index][2] < 0.201);
    }
    assert.deepEqual(src, points);
    const mesh = campusStairRibbon(points);
    assert.ok(
      mesh.length > 0 && mesh.length % 9 === 0 && mesh.every(Number.isFinite),
    );
    const name = db.t[edge.change!].id;
    if (name === "1644499") {
      // The first step starts only 15 mm from the lower station.
      const first = guide.find((v) => v[2] === points[1][2])!;
      assert.ok(first[0] >= 113.414_645 * 0.3048);
      assert.ok(Math.abs(guide.at(-1)![0] - points.at(-1)![0]) < 0.001);
    }
    if (name === "1620957") {
      // Native leading edges across the widest stroke, local feet.
      const leading = [
        453.453_11, 454.379_09, 455.305_72, 456.233_46, 457.161_32, 458.053_11,
      ];
      for (const [j, y] of leading.entries()) {
        const first = guide.find((v) => v[2] === points[j + 1][2])!;
        assert.ok(-first[1] / 0.3048 <= y);
      }
      const last = points.at(-2)!;
      const atTop = guide.find((v) => v[2] === points.at(-1)![2])!;
      assert.ok(Math.abs(atTop[1] - last[1]) < 0.145);
      assert.ok(Math.abs(atTop[1] - points.at(-1)![1]) > 0.5);
    }
    if (name === "1949419") {
      assert.equal(points.length, 7);
      for (const [i, p] of points.entries()) {
        assert.ok(Math.abs(p[2] - i / 6) < 0.0001);
        if (i) assert.ok(p[0] < points[i - 1][0] && p[1] < points[i - 1][1]);
      }
      assert.equal(new Set(guide.map((p) => p[2])).size, 7);
    }
    if (name === "1696006")
      assert.equal(mesh.length - routeRibbonPositions(points).length, 24 * 18);
    count++;
  }
  assert.equal(count, 6);
});
test("Straight stretches keep their original geometry on both sides of a stepped flight", () => {
  assert.deepEqual(stairStrokeStations([]), []);
  assert.deepEqual(stairStrokeStations([[1, 2, 0]]), [[1, 2, 0]]);
  const flat: [[number, number, number], [number, number, number]] = [
    [0, 0, 4],
    [3, 5, 4],
  ];
  assert.deepEqual(stairStrokeStations(flat), flat);
  assert.deepEqual(campusStairRibbon(flat), routeRibbonPositions(flat));
});

test("sloping guide and selected path respect the same cap depth at every pixel density", () => {
  const line = new MeshBasicMaterial(),
    guide = new MeshBasicMaterial();
  const pixel = new Vector2();
  for (const mat of [line, guide]) {
    matchFloorDepth(mat, pixel);
    assert.equal(mat.depthTest, true);
    assert.equal(mat.depthWrite, true);
    assert.equal(mat.polygonOffsetFactor, 0);
    assert.equal(mat.polygonOffsetUnits, -8);
    const shader = {
      vertexShader: "#include <project_vertex>",
      uniforms: {} as Record<string, { value: unknown }>,
    };
    mat.onBeforeCompile(
      shader as Parameters<typeof mat.onBeforeCompile>[0],
      {} as Parameters<typeof mat.onBeforeCompile>[1],
    );
    assert.equal(shader.uniforms.floorPixelScale.value, pixel);
    assert.ok(shader.vertexShader.startsWith("uniform vec2 floorPixelScale;"));
    assert.match(shader.vertexShader, /gl_Position.z -=/);
  }
  for (const ratio of [1, 1.5, 2, 3]) {
    resizeFloorBias(pixel, 392 * ratio, 456 * ratio);
    assert.equal(pixel.x, 16 / (392 * ratio));
    assert.equal(pixel.y, 16 / (456 * ratio));
  }
  resizeFloorBias(pixel, 0, 0);
  assert.ok([pixel.x, pixel.y].every(Number.isFinite));
  line.dispose();
  guide.dispose();
});

test("An oblique view of a nosing leaves a bounded display lead without moving either end", () => {
  for (const [run, lead] of [
    [0.2, 0.04],
    [0.28, 0.055],
    [0.35, 0.055],
  ]) {
    const path: [number, number, number][] = [
      [0, 0, 0],
      [run, 0, 1 / 6],
      [run * 2, 0, 1 / 3],
      [run * 3, 0, 0.5],
    ];
    const guides = stairStrokeStations(path);
    for (let i = 1; i < path.length; i++) {
      const top = guides.find((point) => point[2] === path[i][2])!;
      const front = (i - 0.5) * run;
      assert.ok(Math.abs(front - top[0] - lead) < 1e-8);
      assert.ok(top[0] > path[i - 1][0]);
    }
    assert.deepEqual(guides[0], path[0]);
    assert.deepEqual(guides.at(-1), path.at(-1));
    assert.deepEqual(
      guides,
      stairStrokeStations([...path].reverse()).reverse(),
    );
  }
});
