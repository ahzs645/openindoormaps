import { routeRibbonPositions } from "./route-ribbon";

type XYZ = readonly [number, number, number];
const span = (a: XYZ, b: XYZ) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** A display-only line on the upper edge of each step. Join the station
 * on each tread to the nosing on the next. A linear interpolation between
 * centres disappears behind a riser, especially on an extended landing.
 * Use the shorter tread spacing when a full landing abuts the last tread.
 * Preserve the source XY trace, the heights at stations, and all landings.
 * Never stretch this correction over a ramp, a lift or a level walk.
 */
export function stairStrokeStations(stations: readonly XYZ[]): XYZ[] {
  if (stations.length < 2) return [...stations];
  const path =
    stations[0][2] > stations.at(-1)![2] ? [...stations].reverse() : stations;
  const points: XYZ[] = [path[0]];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i],
      stride = span(a, b);
    if (b[2] > a[2] && stride >= 0.001) {
      const previous = i > 1 ? span(path[i - 2], a) : stride;
      const next = i + 1 < path.length ? span(b, path[i + 1]) : stride;
      // A landing can be very close to the first riser. Do not use
      // that short approach as the spacing of the following tread.
      const atBottom = i === 1;
      const atTop = i === path.length - 1;
      const run =
        atBottom && next >= 0.001
          ? next
          : atTop && previous >= 0.001
            ? previous
            : Math.min(
                stride,
                i > 2 && previous >= 0.001 ? previous : stride,
                i < path.length - 2 && next >= 0.001 ? next : stride,
              );
      const t = 1 - (0.5 * run) / stride;
      const endOfTread =
        a[2] === path[0][2] ? Math.max(0, 1 - run / stride) : 0;
      if (endOfTread > 0.001)
        points.push([
          a[0] + (b[0] - a[0]) * endOfTread,
          a[1] + (b[1] - a[1]) * endOfTread,
          a[2],
        ]);
      // On an upper landing the nosing is a half tread beyond the
      // preceding centre, not halfway across the landing.
      const midpoint = atTop ? 1 - t : t;
      // Finish the rise a little ahead of its centreline estimate. This
      // covers the width of the stroke across a curved nosing.
      const fraction = Math.max(
        endOfTread,
        midpoint - Math.min(0.12 * run, 0.035) / stride,
      );
      points.push([
        a[0] + (b[0] - a[0]) * fraction,
        a[1] + (b[1] - a[1]) * fraction,
        b[2],
      ]);
    }
    points.push(b);
  }
  return path === stations ? points : points.reverse();
}

/** Across a flight measured at consecutive tread centres, join the upper
 * edges with a continuous stroke. Round-capped horizontal steps seen
 * nearly edge-on can otherwise shrink to subpixel lines. Preserve every
 * XY station, keep the stroke on or above the tread and leave intermediate
 * landings, repeated XY rises and actual route coordinates untouched. */
export function stairEnvelope(stations: readonly XYZ[]): XYZ[] {
  const guides = stairStrokeStations(stations);
  if (stations.length < 3) return guides;
  const uphill = stations[0][2] < stations.at(-1)![2];
  const path = uphill ? guides : [...guides].reverse();
  if (
    stations.some(
      (pt, i) =>
        i > 0 &&
        (span(stations[i - 1], pt) < 0.001 || pt[2] === stations[i - 1][2]),
    )
  )
    return guides;
  const out = path.map((pt, i): XYZ => {
    const before = path[i - 1],
      after = path[i + 1];
    if (
      !before ||
      !after ||
      pt[2] !== before[2] ||
      pt[2] >= after[2] ||
      pt[2] === path[0][2]
    )
      return pt;
    const a = span(before, pt),
      b = span(pt, after);
    if (a + b < 0.001 || a + b > 0.6) return pt;
    return [pt[0], pt[1], pt[2] + ((after[2] - pt[2]) * a) / (a + b)];
  });
  return uphill ? out : out.reverse();
}

/** Exact same-XY rises (sectioned flights) also need a vertical face.
 * The ordinary plan ribbon deliberately skips a zero-length XY segment. */
export function campusStairRibbon(
  stations: readonly XYZ[],
  radius = 0.09,
): number[] {
  const points = stairEnvelope(stations);
  const out = routeRibbonPositions(
    points,
    radius,
    stations.every((p, i) => i === 0 || p[2] !== stations[i - 1][2]),
  );
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    if (span(a, b) >= 0.001 || a[2] === b[2]) continue;
    const neighbor = [points[i - 2], points[i + 1]].find(
      (p) => p && span(p, a) >= 0.001,
    );
    if (!neighbor) continue;
    const k = radius / span(a, neighbor),
      x = (a[1] - neighbor[1]) * k,
      y = (neighbor[0] - a[0]) * k;
    const left = [a[0] - x, a[1] - y],
      right = [a[0] + x, a[1] + y];
    out.push(
      ...left,
      a[2],
      ...right,
      a[2],
      ...left,
      b[2],
      ...right,
      b[2],
      ...left,
      b[2],
      ...right,
      a[2],
    );
  }
  return out;
}
