import type { FeatureCollection, MultiPolygon, Polygon } from "geojson";
import type { IndoorDataset } from "./contract";
import { nativeEditPoint } from "./map-edits";
import { geographicPoint } from "./routing";

type Point = [number, number];
type Parts = Point[][][];
type Bounds = [number, number, number, number];

// In model feet. This is a drawing approximation for raised caps only.
const epsilon = 1e-7;
const maxDepth = 0.35;
const maxSpan = 6;
const bounds = (points: Point[], margin = 0): Bounds => {
  let x = Infinity,
    y = Infinity,
    u = -Infinity,
    v = -Infinity;
  for (const [a, b] of points) {
    x = Math.min(x, a);
    y = Math.min(y, b);
    u = Math.max(u, a);
    v = Math.max(v, b);
  }
  return [x - margin, y - margin, u + margin, v + margin];
};
const overlaps = (a: Bounds, b: Bounds) =>
  a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
const turn = (a: Point, b: Point, p: Point) =>
  (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
const area = (ring: Point[]) =>
  ring.reduce(
    (sum, p, i) => sum + turn(ring[0], p, ring[(i + 1) % ring.length]),
    0,
  ) / 2;
const length = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);

// The cap cells must supply the perimeter. Sum directed spans along each
// side, cancelling internal seams. Equal area alone could admit a stale
// perimeter or one shifted from the prepared surface.
function matchesCap(ring: Point[], cap: Parts) {
  const winding = Math.sign(area(ring));
  const cells = cap.map(([cell]) =>
    Math.sign(area(cell)) === winding ? cell : [...cell].reverse(),
  );
  return ring.every((a, i) => {
    const b = ring[(i + 1) % ring.length],
      span = length(a, b);
    const x = (b[0] - a[0]) / span,
      y = (b[1] - a[1]) / span;
    const along = (p: Point) =>
      Math.max(0, Math.min(span, (p[0] - a[0]) * x + (p[1] - a[1]) * y));
    let covered = 0;
    for (const cell of cells) {
      let prev = cell.at(-1)!;
      let hits = Math.abs(turn(a, b, prev)) <= span * epsilon;
      for (const next of cell) {
        const here = Math.abs(turn(a, b, next)) <= span * epsilon;
        if (hits && here) covered += along(next) - along(prev);
        prev = next;
        hits = here;
      }
    }
    return Math.abs(covered - span) < epsilon;
  });
}

function straightRuns(points: Point[]) {
  const ring: Point[] = [];
  for (const p of points)
    if (ring.length === 0 || length(ring.at(-1)!, p) > epsilon) ring.push(p);
  if (ring.length > 0 && length(ring[0], ring.at(-1)!) <= epsilon) ring.pop();
  // A zero-width out-and-back spur can put a long freestanding side
  // through an adjacent block. Coalesce it only when the paint cells
  // confirm the resulting contour below.
  for (let i = 0; ring.length >= 3 && i < ring.length; ) {
    const a = ring[(i + ring.length - 1) % ring.length],
      p = ring[i],
      b = ring[(i + 1) % ring.length];
    if (Math.abs(turn(a, b, p)) <= epsilon * length(a, b)) {
      ring.splice(i, 1);
      i = Math.max(0, i - 1);
    } else i++;
  }
  return ring;
}

// The edge of a prepared cap can include a run of short outward jogs.
// Replace the whole run only where the new edge continues the adjoining
// wall and all skipped points lie on the outside. A cut may never grow
// into a doorway, recess or corridor. Reject a fold or a nearby return.
function trim(ring: Point[], obstacles: Bounds[]) {
  const n = ring.length;
  const edges = ring.map((p, i) => bounds([p, ring[(i + 1) % n]]));
  const winding = Math.sign(area(ring));
  const out: Point[] = [];
  // Start at a long edge so the first/last input vertex is not special.
  let start = 0;
  for (let i = 1; i < n; i++)
    if (
      length(ring[i], ring[(i + 1) % n]) >
      length(ring[start], ring[(start + 1) % n])
    )
      start = i;
  const at = (i: number) => ring[(i + start + n) % n];
  for (let i = 0; i < n; i++) {
    const a = at(i);
    out.push(a);
    for (let j = Math.min(i + 10, n, i + n - 2); j >= i + 2; j--) {
      const b = at(j),
        span = length(a, b);
      if (span < 0.25 || span > maxSpan) continue;
      const before = at(i - 1),
        after = at(j + 1);
      if (
        Math.abs(turn(a, b, before)) > 0.01 * span * length(before, a) &&
        Math.abs(turn(a, b, after)) > 0.01 * span * length(b, after)
      )
        continue;
      const run = Array.from({ length: j - i + 1 }, (_, k) => at(i + k));
      if (
        run.some((p) => {
          const depth = (-winding * turn(a, b, p)) / span;
          const along =
            ((b[0] - a[0]) * (p[0] - a[0]) + (b[1] - a[1]) * (p[1] - a[1])) /
            span;
          return (
            depth < -epsilon ||
            depth > maxDepth ||
            along < -epsilon ||
            along > span + epsilon
          );
        })
      )
        continue;
      const box = bounds(run, epsilon);
      if (obstacles.some((rect) => overlaps(box, rect))) continue;
      let clear = true;
      for (let k = j + 1; k < i + n - 1; k++)
        if (overlaps(box, edges[(k + start) % n])) {
          clear = false;
          break;
        }
      if (!clear) continue;
      i = j - 1;
      break;
    }
  }
  return out;
}

function simple(ring: Point[]) {
  const n = ring.length;
  const edges = ring.map((p, i) => bounds([p, ring[(i + 1) % n]]));
  for (let i = 0; i < n; i++) {
    const a = ring[i],
      b = ring[(i + 1) % n],
      box = edges[i];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = ring[j],
        d = ring[(j + 1) % n];
      if (
        overlaps(box, edges[j]) &&
        turn(a, b, c) * turn(a, b, d) <= 0 &&
        turn(c, d, a) * turn(c, d, b) <= 0
      )
        return false;
    }
  }
  return true;
}

/** Compile a drawing copy for the simple 3D mesh only. Use the post-cut
 * perimeter to group contained cap cells. Leave multi-part blocks, holes,
 * exact aperture cuts and ambiguous boundaries on the normal renderer. */
export function simplifiedBlockSurfaces(
  data: IndoorDataset,
  blocks: FeatureCollection<MultiPolygon>,
  doors: FeatureCollection<Polygon>,
): FeatureCollection<MultiPolygon> {
  const panels = doors.features.map((f) =>
    bounds(
      f.geometry.coordinates[0].map((p) => nativeEditPoint(data, [p[0], p[1]])),
      0.3,
    ),
  );
  const outlines = blocks.features.map((f) => {
    const parts = f.properties?.nativeBoundaryPartsFeet as Parts | undefined;
    const lines =
      parts?.flat() ??
      f.geometry.coordinates
        .flat()
        .map((r) => r.map((p) => nativeEditPoint(data, [p[0], p[1]])));
    return { parts, lines, box: bounds(lines.flat(), 0.03) };
  });
  return {
    ...blocks,
    features: blocks.features.map((f, i) => {
      const p = f.properties;
      const { parts, box } = outlines[i];
      const cap = p?.nativeDisplayPartsFeet as Parts | undefined;
      if (
        !p?.nativePhysical ||
        !cap?.length ||
        parts?.length !== 1 ||
        parts[0].length !== 1 ||
        p.nativeDisplayExactParts ||
        p.nativeDisplayResidualParts ||
        cap.length > 128 ||
        cap.some((part) => part.length !== 1 || part[0].length < 3) ||
        parts[0][0].length > 128
      )
        return f;
      const ring = straightRuns(parts[0][0]);
      if (ring.length < 3 || !simple(ring)) return f;
      const total = cap.reduce((s, part) => s + Math.abs(area(part[0])), 0);
      if (
        !(total > 0) ||
        Math.abs(Math.abs(area(ring)) - total) > 1e-6 ||
        !matchesCap(ring, cap)
      )
        return f;
      const obstacles = panels.filter((r) => overlaps(box, r));
      outlines.forEach((other, k) => {
        if (k === i || !overlaps(box, other.box)) return;
        for (const line of other.lines)
          line.forEach((a, j) =>
            obstacles.push(bounds([a, line[(j + 1) % line.length]], 0.03)),
          );
      });
      const trimmed = trim(ring, obstacles);
      const drawing =
        trimmed.length === ring.length ? ring : straightRuns(trimmed);
      if (
        drawing.length < 3 ||
        (drawing !== ring && !simple(drawing)) ||
        Math.abs(area(drawing) - area(ring)) > total * 0.005
      )
        return f;
      const coordinates = [...drawing, drawing[0]].map((q) =>
        geographicPoint(data, q),
      );
      return {
        ...f,
        properties: { ...p, nativeBoundaryPartsFeet: [[drawing]] },
        geometry: { ...f.geometry, coordinates: [[coordinates]] },
      };
    }),
  };
}
