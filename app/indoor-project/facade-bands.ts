import type { Polygon, Position } from "geojson";

export type FacadeBands = Map<number, Polygon["coordinates"] | null>;

// Metres in the local floor plane. Keep each detour within one wall thickness.
// The span applies to a single recess, even along a repeated row of windows.
export const MAX_RETURN_METRES = 0.18;
const span = 5;
const epsilon = 0.002;

/**
 * Only supported, door-free edges of one slab ring may be joined.
 * Map keys are the starting vertex indices. Missing keys are hard stops,
 * including split levels and unsupported runs. A null marks a sub-cell
 * return that can only be crossed perpendicular to the run.
 * Keep the original end caps so the next corner still meets the wall.
 */
export function straightFacadeBands(
  ring: Position[],
  bands: FacadeBands,
  dx: number,
  dy: number,
) {
  const n = ring.length - 1;
  if (bands.size === 0) return [];
  const closed = ring[0][0] === ring[n][0] && ring[0][1] === ring[n][1];
  let start = 0;
  if (closed) {
    // A seam in the input ring need not be a corner. Begin after a gap or
    // on the longest supported edge of an uninterrupted perimeter.
    let longest = 0;
    for (let i = 0; i < n; i++) {
      if (!bands.has(i)) {
        start = i + 1;
        break;
      }
      const length = Math.hypot(
        (ring[i + 1][0] - ring[i][0]) * dx,
        (ring[i + 1][1] - ring[i][1]) * dy,
      );
      if (length > longest) {
        longest = length;
        start = i;
      }
    }
  }
  const result: Polygon["coordinates"][] = [];
  for (let i = start; i < start + n; i++) {
    const first = bands.get(i % n);
    if (!first) continue;
    const a = ring[i % n],
      b = ring[(i % n) + 1];
    const vx = (b[0] - a[0]) * dx,
      vy = (b[1] - a[1]) * dy;
    const length = Math.hypot(vx, vy);
    let along = length,
      across = 0,
      flatEnd = length;
    let last = i;
    // Project on the original run, never on an incrementally bent chord.
    // Require a return to the same line AND a forward continuation on it.
    for (let j = i + 1; j < start + n && bands.has(j % n); j++) {
      const p = ring[(j % n) + 1];
      const x = (p[0] - a[0]) * dx,
        y = (p[1] - a[1]) * dy;
      const u = (x * vx + y * vy) / length,
        v = (y * vx - x * vy) / length;
      if (
        u < along - epsilon ||
        Math.abs(v) > MAX_RETURN_METRES ||
        along - flatEnd > span
      )
        break;
      // Rasterisation can miss a short crosspiece between two offset
      // strips. It may contribute depth only, never length or an end cap.
      if (!bands.get(j % n)) {
        if (
          Math.abs(u - along) > epsilon ||
          !bands.get((j - 1) % n) ||
          !bands.get((j + 1) % n)
        )
          break;
      } else if (
        Math.abs(across) <= epsilon &&
        Math.abs(v) <= epsilon &&
        u > along
      ) {
        last = j;
        flatEnd = u;
      }
      along = u;
      across = v;
    }
    if (last === i) result.push(first);
    else {
      const end = bands.get(last % n)![0];
      result.push([[first[0][0], end[1], end[2], first[0][3], first[0][0]]]);
      i = last;
    }
  }
  return result;
}
