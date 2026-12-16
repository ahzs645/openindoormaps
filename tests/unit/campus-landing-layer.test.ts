import assert from "node:assert/strict";
import test from "node:test";
import {
  briefLandingCaption,
  landingCaption,
  shortRiseIconLimits,
} from "../../app/indoor-project/campus-landing-layer";

test("tight landings retain the name, direction and height without shortening route cues", () => {
  const brief = briefLandingCaption;
  assert.equal(brief("Side steps · Up 1 m"), "Side steps ↑1\u202fm");
  assert.equal(brief("Curved steps · Down 1 m"), "Curved steps ↓1\u202fm");
  assert.equal(brief("Ramp · Up 0.75 m"), "Ramp ↑0.75\u202fm");
  assert.equal(brief("6 side steps · Down 1 m on Floor 1"), undefined);
  assert.equal(brief("24 steps · Up 3 m to Floor 4"), undefined);
  assert.equal(brief("Lift · 1, 2"), undefined);
});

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
  placeEndpoint,
  placeCaption,
  placeWithLeader,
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

test("a narrow phone keeps the lower ramp caption between both switchback guides", () => {
  // Relative projected screen points at the west approach of Building 08.
  // The raised and lower runs share the map but have different projections.
  const tilted = [
    px(132, 272, 116, 225),
    px(103, 228, 116, 225),
    px(132, 272, -201, 331),
    px(103, 228, -10, 237),
  ];
  const flat = [
    px(140, 327, 120, 257),
    px(109, 261, 120, 257),
    px(140, 327, -190, 423),
    px(109, 261, -10, 296),
    px(1, 256, 147, 214),
    px(217, 295, 195, 225),
    px(141, 327, 394, 254),
    px(179, 221, 195, 225),
  ];
  for (const [lines, x, y] of [
    [tilted, 103, 228],
    [flat, 109, 261],
  ] as const) {
    const keep = [{ left: x - 9, right: x + 9, top: y - 9, bottom: y + 9 }];
    if (lines === flat)
      keep.push(
        { left: 138, right: 156, top: 205, bottom: 223 },
        { left: 194, right: 212, top: 237, bottom: 255 },
        { left: 24, right: 190, top: 182, bottom: 204 },
      );
    const first = placeCaption(x, y, 94, 29, 392, 457, keep, true, lines);
    const best =
      first?.rank === 0
        ? first
        : placeWithLeader(x, y, 94, 29, 392, 457, keep, lines);
    assert(best && best.rank === 0);
    assert(lines.every((s) => !coversLine(best.box, s)));
    assert(best.box.left >= 0 && best.box.right <= 392);
    if (lines === tilted) assert.equal(best.stem, undefined);
    else {
      const stem = best.stem;
      assert(stem && lines.every((s) => !coversLine(stem, s)));
      assert(stem.left < x && stem.right > x && stem.bottom - stem.top <= 26);
      const closed = [...keep, { left: 0, right: 392, top: 0, bottom: 457 }];
      assert.equal(
        placeWithLeader(x, y, 94, 29, 392, 457, closed, lines),
        undefined,
      );
      assert.equal(
        placeWithLeader(x, y, 94, 29, 392, 457, keep, [
          ...lines,
          px(x, 0, x, 457, 3),
          px(0, y, 392, y, 3),
        ]),
        undefined,
      );
    }
  }
});

test("a side leader can clear a sloping outbound route and the map toolbar", () => {
  const x = 196,
    y = 190;
  const path = [
    px(x, y, 211, 238, 3),
    px(x, y, 184, 175, 3),
    px(184, 175, 253, 123, 3),
    px(0, 225, 98, 217),
    px(110, 217, 123, 260),
  ];
  const keep = [
    { left: 187, right: 205, top: 181, bottom: 199 },
    { left: 339, right: 388, top: 5, bottom: 206 },
  ];
  const free = placeWithLeader(x, y, 94, 42, 392, 457, keep, path);
  assert(free && free.stem && free.rank === 0);
  const stem = free.stem;
  assert(path.every((s) => !coversLine(free.box, s) && !coversLine(stem, s)));
  assert(free.box.right <= 339);
});

import { journeyLabel } from "../../app/indoor-project/campus-itinerary";
import type { CentralRoute } from "../../app/indoor-project/central-routing";

test("adjacent local flights keep distinct names and both directions on Floor 1", () => {
  for (const [id, name, lower, upper] of [
    ["1949419", "Side steps", 311, 1_487_816],
    ["1620957", "Curved steps", 311, 1_487_816],
    ["1644499", "West steps", 1_450_417, 311],
  ] as const) {
    for (const [from, to, rise, direction] of [
      [lower, upper, 1, "Up"],
      [upper, lower, -1, "Down"],
    ] as const) {
      const route = {
        campusChanges: [
          {
            id,
            name,
            from,
            to,
            steps: 6,
            kind: "local-steps",
            rise,
            fromBuilding: "08",
            uncertain: false,
          },
        ],
      } as CentralRoute;
      const boarding = journeyLabel(route, id, from);
      assert(boarding);
      assert.equal(journeyLabel(route, id, to), undefined);
      const short = direction + " 1 m";
      const movement = short + " on Floor 1";
      assert.equal(
        landingCaption("Steps · " + short, name),
        name + " · " + short,
      );
      assert.equal(
        landingCaption("Steps · " + movement, name),
        name + " · " + movement,
      );
      assert.equal(
        landingCaption(boarding.label, name),
        "6 " + name.toLowerCase() + " · " + movement,
      );
      assert.equal(
        landingCaption(boarding.detail, name),
        "6 " + name.toLowerCase() + " · Stay on Floor 1\n" + movement,
      );
    }
  }
  for (const name of [undefined, null, false, 7, "", "   "])
    assert.equal(landingCaption("6 steps · Up 1 m", name), "6 steps · Up 1 m");
  assert.equal(landingCaption("Ramp · Up 1 m", "Side steps"), "Ramp · Up 1 m");
});

test("the start badge clears a short flight even when a tilted camera projects the upper pin onto it", () => {
  const origin = [53, 203] as const;
  const normal = placeEndpoint(...origin, 20, 21, 392, 457, [], []);
  assert.equal(normal.dy, -21 * 0.82);
  for (const [x, y] of [
    [55, 214],
    [53, 203],
    [48, 192],
  ]) {
    const icon = { left: x - 10, right: x + 10, top: y - 10, bottom: y + 10 };
    const leg = px(x, y, x + 36, y + 17, 3);
    const { box } = placeEndpoint(...origin, 20, 21, 392, 457, [icon], [leg]);
    assert(
      box.right <= icon.left ||
        box.left >= icon.right ||
        box.bottom <= icon.top ||
        box.top >= icon.bottom,
    );
    assert(!coversLine(box, leg));
    assert(
      box.left >= 0 && box.top >= 0 && box.right <= 392 && box.bottom <= 457,
    );
  }
});

test("a phone keeps the boarding captions clear of both selected flights", () => {
  for (const [a, b] of [
    [
      [90, 231],
      [243, 254],
    ],
    [
      [55, 214],
      [223, 246],
    ],
  ] as const) {
    const flight = [
      px(55, 214, 90, 231, 3),
      px(90, 231, 128, 272, 3),
      px(128, 272, 223, 246, 3),
      px(223, 246, 243, 254, 3),
      px(243, 254, 351, 231, 3),
    ];
    const keep = [
      { left: 340, right: 392, top: 0, bottom: 178 },
      ...[
        [55, 214],
        [90, 231],
        [223, 246],
        [243, 254],
      ].map(([x, y]) => ({
        left: x - 10,
        right: x + 10,
        top: y - 10,
        bottom: y + 10,
      })),
    ];
    for (const [x, y] of [a, b]) {
      const trial = placeCaption(x, y, 94, 48, 392, 457, keep, false, flight);
      const usable =
        trial && trial.rank === 0
          ? trial
          : placeWithLeader(x, y, 94, 48, 392, 457, keep, flight, true);
      assert(usable);
      assert(
        flight.every(
          (s) =>
            !coversLine(usable.box, s) &&
            (!usable.stem || !coversLine(usable.stem, s)),
        ),
      );
      keep.push(usable.box);
    }
  }
});
