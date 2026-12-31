import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { Box3, Frustum, Matrix4, OrthographicCamera, Vector3 } from "three";
import { decodeScene } from "../../app/campus-map/scene-data";
import { createMesh } from "../../app/indoor-project/vendor/geo-toolkit/indoor/scene-mesh.js";
import {
  routeFrame,
  routeZoom,
  sceneMotion,
} from "../../app/indoor-project/vendor/geo-toolkit/indoor/scene-motion.js";
import {
  overlapsRoute,
  placeStops,
  type ProjectedRoute,
} from "../../app/indoor-project/vendor/geo-toolkit/indoor/scene-route.js";
import { sceneBuffer } from "../../app/indoor-project/vendor/geo-toolkit/indoor/scene-buffer.js";

function cameraAt(centre: Vector3, angle: number, zoom: number, phone = false) {
  const w = phone ? 390 : 1280,
    h = phone ? 844 : 800;
  const camera = new OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, 1, 3000);
  camera.position
    .setFromSphericalCoords(940, angle, phone ? -0.16 : -1.19)
    .add(centre);
  camera.lookAt(centre);
  camera.zoom = zoom;
  camera.setViewOffset(w, h, phone ? 0 : -178, phone ? 189 : 0, w, h);
  camera.updateMatrixWorld();
  return camera;
}

function screen(point: Vector3, camera: OrthographicCamera) {
  camera.updateMatrixWorld();
  const p = point.clone().project(camera);
  // Relative to the middle of the canvas, the CSS transform origin.
  return [p.x * camera.right, -p.y * camera.top];
}

test("Retargeting zoom keeps the cursor fixed and a drag takes the displayed pose", () => {
  const target = new Vector3();
  const camera = cameraAt(target, 0.76, 4);
  const motion = sceneMotion(camera, target);
  assert.equal(motion.advance(0, false), false);
  const anchor = new Vector3(18, 0, 40);
  const [x, y] = screen(anchor, camera);
  function zoomTo(scale: number) {
    const next = anchor.clone().multiplyScalar(1 - 4 / scale);
    camera.position.sub(target).add(next);
    target.copy(next);
    camera.zoom = scale;
    camera.updateProjectionMatrix();
  }
  zoomTo(8);
  motion.begin(250, 0);
  assert.ok(motion.advance(70, false));
  const mid = motion.view.zoom;
  assert.ok(mid > 4 && mid < 8);
  zoomTo(16);
  motion.begin(250, 70);
  assert.ok(motion.advance(120, false));
  assert.ok(motion.view.zoom > mid && motion.view.zoom < 16);
  const [u, v] = screen(anchor, motion.view);
  assert.ok(Math.abs(u - x) < 1e-6 && Math.abs(v - y) < 1e-6);
  const drawn = motion.view.clone();
  motion.interrupt();
  assert.equal(motion.advance(500, false), false);
  assert.equal(camera.zoom, drawn.zoom);
  assert.deepEqual(camera.position, drawn.position);
  assert.ok(
    camera
      .getWorldDirection(new Vector3())
      .angleTo(target.sub(camera.position)) < 1e-6,
  );
});

test("Plan, tilt and mobile sheet transitions land exactly and respect reduced motion", () => {
  const target = new Vector3();
  const camera = cameraAt(target, 1e-6, 6, true);
  const motion = sceneMotion(camera, target);
  motion.advance(0, false);
  camera.copy(cameraAt(target, 0.76, 12, true));
  camera.setViewOffset(390, 844, 0, 70, 390, 844);
  motion.begin(300, 50);
  assert.equal(motion.advance(130, false), true);
  assert.ok(motion.view.view!.offsetY > 70 && motion.view.view!.offsetY < 189);
  assert.ok(
    motion.view.position.y > camera.position.y && motion.view.position.y < 940,
  );
  assert.equal(motion.advance(350, false), false);
  assert.deepEqual(motion.view.position, camera.position);
  assert.equal(motion.view.zoom, 12);
  assert.deepEqual(motion.view.view, camera.view);
  camera.copy(cameraAt(target, 1e-6, 4, true));
  motion.begin(300, 400);
  assert.equal(motion.advance(401, true), false);
  assert.equal(motion.view.zoom, 4);
  assert.deepEqual(motion.view.position, camera.position);
});

test("A gesture can take over midway through a sheet resize without a jump", () => {
  const target = new Vector3(5, 1, 4);
  const camera = cameraAt(target, 0.9, 12, true);
  const motion = sceneMotion(camera, target);
  motion.advance(0, false);
  camera.setViewOffset(390, 844, 0, 70, 390, 844);
  motion.begin(300, 40);
  assert.ok(motion.advance(100, false));
  const anchor = new Vector3(-8, 0, 2);
  const [x, y] = screen(anchor, motion.view);
  motion.interrupt();
  assert.equal(motion.advance(200, false), false);
  assert.equal(motion.view.view?.offsetY, 70);
  const [u, v] = screen(anchor, motion.view);
  assert.ok(Math.abs(x - u) < 1e-6 && Math.abs(y - v) < 1e-6);
  motion.begin(300, 300);
  assert.equal(
    motion.advance(301, false),
    false,
    "an unchanged focus stays idle",
  );
});

test("Successive wheel events make progress even when every frame is retargeted", () => {
  const target = new Vector3();
  const camera = cameraAt(target, 0.76, 6);
  const motion = sceneMotion(camera, target);
  motion.advance(0, false);
  motion.begin(140, 10);
  for (let i = 1; i <= 10; i++) {
    const before = motion.view.zoom;
    const now = 16 * i;
    motion.begin(140, now);
    camera.zoom *= 1.1;
    camera.updateProjectionMatrix();
    assert.ok(motion.advance(now, false));
    assert.ok(motion.view.zoom > before && motion.view.zoom < camera.zoom);
  }
  assert.equal(motion.advance(300, false), false);
  assert.equal(motion.view.zoom, camera.zoom);
});

test("Long trips fit at both tilts and short trips retain their requested zoom", () => {
  const centre = new Vector3(0, 2, 0);
  const route = [
    new Vector3(-200, 2, 100),
    new Vector3(140, 20, -160),
    new Vector3(200, 1, 60),
  ];
  for (const phone of [false, true]) {
    const safe = phone
      ? { left: 32, right: 314, top: 132, bottom: 334 }
      : { left: 420, right: 1194, top: 96, bottom: 720 };
    for (const tilt of [1e-6, 0.76, 1.2]) {
      const camera = cameraAt(centre, tilt, 10, phone);
      const zoom = routeZoom(camera, centre, route, 10, safe);
      assert.ok(zoom > 0 && zoom < 10);
      camera.zoom = zoom;
      camera.updateProjectionMatrix();
      for (const point of route) {
        const [dx, dy] = screen(point, camera);
        const x = camera.right + dx,
          y = camera.top + dy;
        assert.ok(x >= safe.left - 1e-6 && x <= safe.right + 1e-6);
        assert.ok(y >= safe.top - 1e-6 && y <= safe.bottom + 1e-6);
      }
      assert.equal(
        routeZoom(camera, centre, [centre, new Vector3(1, 2, 3)], 10, safe),
        10,
      );
    }
  }
});

test("A short leg leaves space between pins, even when tilted towards the viewer", () => {
  const camera = cameraAt(new Vector3(), 0.76, 2, true);
  const stops = [new Vector3(0, 0, -2), new Vector3(0, 0, 2)];
  const { scale } = routeFrame(camera, stops, 0.8, 490, false);
  camera.zoom = scale;
  camera.updateProjectionMatrix();
  const [[a, b], [x, y]] = stops.map((p) => screen(p, camera));
  assert.ok(Math.hypot(a - x, b - y) >= 47.99);
  assert.ok(scale <= (242 * 0.72 * 2.5) / 24);
  const shared = routeFrame(camera, [stops[0], stops[0]], 0.8, 490, false);
  assert.ok(Number.isFinite(shared.scale));
  assert.ok(shared.scale < scale);
});

test("A drag scrolls the same floor image until the margin is used, then restores full detail", () => {
  for (const phone of [false, true]) {
    const canvas = { style: { transform: "" } } as HTMLCanvasElement;
    const buffer = sceneBuffer(canvas);
    const camera = cameraAt(
      new Vector3(),
      phone ? 0.76 : 1e-6,
      11.090_650_480_754_581,
      phone,
    );
    const buffered = buffer.frame(camera, true)!;
    const scale = Number(canvas.style.transform.match(/scale\(([^)]+)/)?.[1]);
    assert.ok(scale > 1);
    const point = new Vector3(1.2, 5, 8);
    const [x, y] = screen(point, buffered);
    camera.position.x += 2;
    camera.position.z += 0.75;
    assert.equal(buffer.frame(camera, true), null);
    const delta = canvas.style.transform.match(
      /translate3d\(([^,]+)px,([^,]+)px/,
    )!;
    const [u, v] = screen(point, camera);
    assert.ok(Math.abs(x * scale + Number(delta[1]) - u) < 1e-6);
    assert.ok(Math.abs(y * scale + Number(delta[2]) - v) < 1e-6);
    camera.position.x += 100;
    assert.ok(buffer.frame(camera, true));
    camera.zoom *= 1.1;
    camera.updateProjectionMatrix();
    assert.equal(buffer.frame(camera, true), null);
    camera.lookAt(new Vector3());
    assert.ok(buffer.frame(camera, true));
    buffer.reset();
    assert.equal(buffer.active, false);
    assert.equal(canvas.style.transform, "");
    assert.ok(buffer.frame(camera, true));
  }
});

test("An anchored zoom reuses the native drawing only while it covers every corner", () => {
  for (const phone of [false, true]) {
    const canvas = { style: { transform: "" } } as HTMLCanvasElement;
    const buffer = sceneBuffer(canvas);
    const camera = cameraAt(new Vector3(), 0.76, 8, phone);
    const world = new Vector3(24, 5, 4);
    const [x, y] = screen(world, camera);
    assert.equal(buffer.frame(camera, false), camera);
    camera.zoom *= 1.15;
    camera.position.x += 0.7;
    camera.updateProjectionMatrix();
    assert.equal(buffer.frame(camera, true), null);
    const delta = canvas.style.transform.match(
      /translate3d\(([^,]+)px,([^,]+)px/,
    )!;
    const [u, v] = screen(world, camera);
    assert.ok(Math.abs(1.15 * x + Number(delta[1]) - u) < 1e-6);
    assert.ok(Math.abs(1.15 * y + Number(delta[2]) - v) < 1e-6);
    camera.zoom *= 2;
    assert.ok(buffer.frame(camera, true));
    assert.equal(buffer.frame(camera, false), camera);
    assert.equal(buffer.active, false);
    camera.zoom /= 2;
    assert.ok(buffer.frame(camera, true));
  }
});

test("Room numbers give way to the route, endpoints and step cue, but not empty space between floors", () => {
  const line: ProjectedRoute = {
    segments: [
      [
        [0, 0],
        [200, 200],
      ],
      [
        [300, 200],
        [300, 30],
      ],
    ],
    stops: [
      { point: [0, 0], label: "A", radius: 12 },
      { point: [200, 200], label: "To 2", radius: 24 },
    ],
    step: [
      [110, 110],
      [120, 120],
    ],
  };
  assert.ok(overlapsRoute(line, 60, 60, 20));
  assert.ok(overlapsRoute(line, 300, 100, 25));
  assert.ok(overlapsRoute(line, -30, 0, 20));
  assert.ok(overlapsRoute(line, 241, 220, 20));
  assert.ok(overlapsRoute(line, 145, 84, 20));
  assert.equal(overlapsRoute(line, 250, 200, 20), false);
  assert.equal(overlapsRoute(line, 55, 167, 20), false);
  assert.equal(overlapsRoute(line, 300, 10, 20), false);
});

test("Transfer labels make room for lifts and destinations while anchors stay fixed", () => {
  const line: ProjectedRoute = {
    segments: [
      [
        [188, 214],
        [209, 252],
      ],
    ],
    stops: [
      { label: "From 1", point: [188, 214], radius: 28 },
      { label: "B", point: [209, 252], radius: 12 },
    ],
    step: [],
  };
  const bounds = { left: 4, right: 328, top: 112, bottom: 350 };
  placeStops(line, [[188, 214]], bounds);
  assert.deepEqual(line.stops[0].caption, [188, 181]);
  assert.deepEqual(line.stops[0].point, line.segments[0][0]);
  assert.equal(line.stops[1].caption, undefined);
  assert.ok(overlapsRoute(line, 188, 174, 18));
  placeStops(line, [], bounds);
  assert.equal(line.stops[0].caption, undefined);
  // If the two captions compete for the same row, keep the pin in place.
  line.stops[1].point = [200, 228];
  placeStops(line, [], { ...bounds, top: 190 });
  assert.equal(line.stops[1].caption, undefined);
  assert.ok(line.stops[0].caption);
  assert.deepEqual(line.stops[1].point, [200, 228]);
});

test("Culling preserves every possibly visible triangle in source order and respects seating modes", () => {
  for (const name of ["1", "2", "3", "4", "B"]) {
    const file = new URL(
      "../../app/campus-map/scene/" + name + ".bin",
      import.meta.url,
    );
    const data = decodeScene(gunzipSync(readFileSync(file)));
    const drawing = createMesh(data);
    const { indices, positions, common, solidEnd } = data;
    const box = new Box3(),
      vertex = new Vector3();
    const centre =
      name === "1"
        ? new Vector3(-15, 2, -144)
        : drawing.object.geometry.boundingBox!.getCenter(new Vector3());
    for (const camera of [
      cameraAt(centre, 1e-6, 22.75),
      cameraAt(centre, 0.76, 6.88, true),
      cameraAt(centre, 1.2, 14),
      cameraAt(centre, 1e-6, 0.3),
    ]) {
      const frustum = new Frustum().setFromProjectionMatrix(
        new Matrix4().multiplyMatrices(
          camera.projectionMatrix,
          camera.matrixWorldInverse,
        ),
      );
      for (const steps of [false, true]) {
        drawing.prepare(camera, steps);
        const submitted = new Uint8Array(indices.length / 3);
        let last = 0,
          total = 0;
        for (const { start, count } of drawing.object.geometry.groups) {
          assert.ok(
            start >= last && count > 0 && start % 3 === 0 && count % 3 === 0,
          );
          last = start + count;
          assert.ok(last <= indices.length);
          if (steps && solidEnd < indices.length)
            assert.ok(last <= common || start >= solidEnd);
          else assert.ok(last <= solidEnd);
          submitted.fill(1, start / 3, last / 3);
          total += count;
        }
        if (name === "1" && camera.zoom === 22.75)
          assert.ok(total < indices.length / 4);
        if (camera.zoom === 0.3)
          assert.equal(
            total,
            steps && solidEnd < indices.length
              ? common + indices.length - solidEnd
              : solidEnd,
          );
        for (let i = 0; i < indices.length; i += 3) {
          if (submitted[i / 3]) continue;
          if (
            steps && solidEnd < indices.length
              ? i >= common && i < solidEnd
              : i >= solidEnd
          )
            continue;
          box.makeEmpty();
          for (let j = i; j < i + 3; j++)
            box.expandByPoint(vertex.fromArray(positions, indices[j] * 3));
          if (frustum.intersectsBox(box))
            assert.fail(
              "Visible triangle dropped on floor " + name + " at " + i,
            );
        }
      }
    }
    drawing.dispose();
  }
});
