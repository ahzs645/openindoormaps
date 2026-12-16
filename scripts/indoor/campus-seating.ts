import { matchesCampusSource } from "../../app/indoor-project/campus-link";

// Display review of this source revision only. Two of the native seating
// contexts were dropped during preparation (20261016/outdoor/REPORT.md).
// The paired lecture theatre in Building 07 has the mirrored seating run.
// Never classify ordinary stairs solely by width, colour or room overlap.
const seatingRuns = new Map([
  [1_801_478, 1_801_503],
  [1_808_228, 1_808_234],
  [1_779_473, 1_779_476],
  // Six broad platforms in the middle of the hall. The two normal
  // flights alongside (1279833) stay visible in both modes.
  [1_280_525, 1_280_585],
]);

type Stair = {
  id: string;
  stairElementId: number;
  runElementId: number;
  surfaceKind: string;
};

export function theatreTreads(
  source: unknown,
  bindings: Record<string, string[]>,
) {
  const bound = new Set(Object.values(bindings).flat());
  const current = matchesCampusSource(source);
  return (p: Stair) =>
    current &&
    p.surfaceKind === "tread" &&
    p.id === "source-stair:" + p.stairElementId &&
    !bound.has(p.id) &&
    seatingRuns.get(p.stairElementId) === p.runElementId &&
    seatingRuns.has(p.stairElementId);
}
