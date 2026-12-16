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
