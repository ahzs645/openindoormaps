import assert from "node:assert/strict";
import test from "node:test";
import { shortRiseIconLimits } from "../../app/indoor-project/campus-landing-layer";

test("short-rise markers keep a visible run without resizing isolated landings", () => {
  const point = (x: number, y: number, rise?: string) => ({
    pin: { rise },
    x,
    y,
  });
  const westSteps = [point(0, 0, "1620957"), point(0, 12.8, "1620957")];
  const westRamp = [point(0, 1, "1622190"), point(30, 1, "1622190")];
  const nearby = [point(1, 1), point(2, 1), point(2, 1, "single")];
  assert.deepEqual(
    [...shortRiseIconLimits([...westSteps, ...westRamp, ...nearby])],
    [["1620957", 6]],
  );
  assert.equal(shortRiseIconLimits([westSteps[0], ...nearby]).size, 0);
  for (const span of [0, 4, 10, 12.8, 19, 24.8, 25, 28]) {
    const size = shortRiseIconLimits([
      point(0, 0, "r"),
      point(span, 0, "r"),
    ]).get("r");
    if (span >= 25) assert.equal(size, undefined);
    else {
      assert.ok(size !== undefined && size >= 4);
      if (span >= 10) assert.ok(span - size >= 6);
    }
  }
  assert.equal(
    shortRiseIconLimits([point(0, 0, "r"), point(9, 12, "r")]).get("r"),
    9,
  );
});

import {
  projectStrokes,
  coversLine,
  placeCaption,
  type Stroke,
  type ScreenStroke,
} from "../../app/indoor-project/campus-caption-layout";

const px = (
  x: number,
  y: number,
  u: number,
  v: number,
  priority: ScreenStroke["priority"] = 2,
): ScreenStroke => ({ x, y, u, v, priority });
const point3 = (x: number, y: number, z = 0) => ({ x, y, z });
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

test("labels account for a whole path crossing the view, including offscreen ends", () => {
  const parts: Stroke[] = [
    { a: point3(-2, 0), b: point3(2, 0), priority: 2 },
    { a: point3(0.5, 2), b: point3(0.5, -2), priority: 3 },
    { a: point3(-1, -1), b: point3(0, 0), priority: 1 },
    { a: point3(-3, 1), b: point3(-2, 1), priority: 1 },
    { a: point3(2, 1), b: point3(2, -1), priority: 2 },
    { a: point3(0, 0, 3), b: point3(0.5, 0.5, 5), priority: 2 },
  ];
  const snapshot = structuredClone(parts);
  assert.deepEqual(projectStrokes(parts, identity, 800, 500), [
    px(-400, 250, 1200, 250),
    px(600, -250, 600, 750, 3),
    px(0, 500, 400, 250, 1),
  ]);
  assert.deepEqual(projectStrokes(parts, identity, 0, 400), []);
  assert.deepEqual(
    projectStrokes(
      parts,
      identity.map(() => 0),
      800,
      600,
    ),
    [],
  );
  assert.deepEqual(parts, snapshot);
});

test("clip both depth planes in the tilted view before calculating the caption footprint", () => {
  const s: Stroke = {
    a: point3(-1, 0.5, -2),
    b: point3(1, -0.5, 2),
    priority: 3,
  };
  const from = projectStrokes([s], identity, 400, 400);
  assert.deepEqual(from, [px(100, 150, 300, 250, 3)]);
  assert.deepEqual(
    projectStrokes([{ ...s, a: s.b, b: s.a }], identity, 400, 400),
    [px(300, 250, 100, 150, 3)],
  );
  const tilted = identity.slice();
  tilted[9] = 0.5;
  assert.deepEqual(
    projectStrokes(
      [{ a: point3(0, 0, 0.5), b: point3(0, 0, 1), priority: 1 }],
      tilted,
      400,
      400,
    ),
    [px(200, 150, 200, 100, 1)],
  );
});

test("a caption clears an angled line even when the segment bounding box touches it", () => {
  const box = { left: 40, right: 70, top: 25, bottom: 55 };
  for (const [a, b, c, d, yes] of [
    [20, 0, 100, 20, false],
    [25, 30, 44, 0, false],
    [52, 0, 52, 48, true],
    [48, 31, 48, 31, true],
    [0, 25, 39, 25, true],
    [72, 57, 72, 57, true],
    [74, 57, 74, 57, false],
    [0, 57, 90, 57, true],
    [0, 80, 89, 0, true],
    [80, 0, 120, 80, false],
  ] as const) {
    assert.equal(coversLine(box, px(a, b, c, d)), yes);
    assert.equal(coversLine(box, px(c, d, a, b)), yes);
  }
  assert(!coversLine(box, px(73, 25, 79, 25, 2)));
  assert(coversLine(box, px(73, 25, 79, 25, 3)));
});

test("move only the words to the far side of the landing, retaining the exact pin and guide", () => {
  const center = [{ left: 141, right: 159, top: 141, bottom: 159 }];
  const line = px(175, 0, 175, 300);
  const r = placeCaption(150, 150, 80, 20, 300, 300, center, false, [line]);
  assert(r && r.dx < 0 && r.rank === 0 && !coversLine(r.box, line));
  assert.equal(center.length, 1);
  assert.equal(
    placeCaption(150, 150, 420, 20, 300, 300, center, false, [line]),
    undefined,
  );
  const tablet = [{ left: 0, right: 139, top: 0, bottom: 300 }, ...center];
  const r2 = placeCaption(150, 150, 80, 20, 300, 300, tablet, true, [
    line,
    px(0, 150, 300, 150, 3),
  ]);
  assert(r2 && r2.rank < 3 && r2.box.left >= 139);
});

test("a horizontal ramp and steep stair through the same junction both stay clear", () => {
  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [1240, 864],
    [740, 348],
  ]) {
    const x = width / 2,
      y = height / 2,
      branches = [
        px(-10, y, width + 10, y),
        px(x - 32, -10, x + 32, height + 10, 3),
      ];
    const r = placeCaption(
      x,
      y,
      104,
      34,
      width,
      height,
      [{ left: x - 9, top: y - 9, right: x + 9, bottom: y + 9 }],
      false,
      branches,
    );
    assert(r && r.rank === 0);
    assert(branches.every((b) => !coversLine(r.box, b)));
  }
});
