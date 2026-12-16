import type {
  Feature,
  FeatureCollection,
  MultiPolygon,
  Polygon,
  Position,
} from "geojson";

// The outer face of a simplified wall can lie beyond the finished room
// surface. The margin includes assembly depth and short facade returns.
const reach = 1.25; // metres from the fascia centreline
const cap = 0.55; // retain existing corner overlaps and small jamb gaps

type Local = (point: Position) => Position;
type Interval = [number, number];
type Band = MultiPolygon["coordinates"][number];
type Face = {
  rings: Position[][];
  anonymous: boolean;
  west: number;
  east: number;
  south: number;
  north: number;
};

// A visitor fascia is a rectangle with its first edge along the run.
// Work in a frame parallel to the band. The projection of the floor
// inside the strip is the union of its clipped edges and the intervals
// where the centreline is inside the face (even-odd, including holes).
function spans(faces: Face[], ring: Position[], local: Local): Interval[] {
  const [a, b, c, d] = ring.map(local);
  const x = (a[0] + d[0]) / 2,
    y = (a[1] + d[1]) / 2;
  const endX = (b[0] + c[0]) / 2,
    endY = (b[1] + c[1]) / 2;
  const length = Math.hypot(endX - x, endY - y);
  if (length < 0.001) return [];
  const dx = (endX - x) / length,
    dy = (endY - y) / length;
  const west = Math.min(x, endX) - reach - cap,
    east = Math.max(x, endX) + reach + cap;
  const south = Math.min(y, endY) - reach - cap,
    north = Math.max(y, endY) + reach + cap;
  const parts: Interval[] = [];
  function add(a: number, b: number) {
    const lo = Math.max(0, Math.min(a, b) - cap),
      hi = Math.min(length, Math.max(a, b) + cap);
    if (hi - lo >= 0.001) parts.push([lo, hi]);
  }
  for (const f of faces) {
    if (f.east < west || f.west > east || f.north < south || f.south > north)
      continue;
    const crossings: number[] = [];
    for (const r of f.rings) {
      let u = 0,
        v = 0;
      for (let i = 0; i <= r.length; i++) {
        const q = r[i % r.length];
        const s = (q[0] - x) * dx + (q[1] - y) * dy,
          t = (q[1] - y) * dx - (q[0] - x) * dy;
        if (i > 0) {
          if (v > 0 !== t > 0) crossings.push(u - (v * (s - u)) / (t - v));
          if (Math.min(v, t) <= reach && Math.max(v, t) >= -reach) {
            const clip = (a: number, b: number, h: number, k: number) =>
              Math.abs(h) <= reach
                ? a
                : a + ((Math.sign(h) * reach - h) * (b - a)) / (k - h);
            add(clip(u, s, v, t), clip(s, u, t, v));
          }
        }
        u = s;
        v = t;
      }
    }
    crossings.sort((a, b) => a - b);
    for (let i = 1; i < crossings.length; i += 2)
      add(crossings[i - 1], crossings[i]);
  }
  parts.sort((a, b) => a[0] - b[0]);
  const runs: Interval[] = [];
  for (const [lo, hi] of parts) {
    const last = runs.at(-1);
    if (last && lo / length <= last[1])
      last[1] = Math.max(last[1], hi / length);
    else runs.push([lo / length, hi / length]);
  }
  return runs;
}

function slice(band: Band, lo: number, hi: number): Band {
  if (lo === 0 && hi === 1) return band;
  const [a, b, c, d] = band[0];
  const lerp = (p: Position, q: Position, t: number) => [
    p[0] + t * (q[0] - p[0]),
    p[1] + t * (q[1] - p[1]),
  ];
  const first = lerp(a, b, lo);
  return [[first, lerp(a, b, hi), lerp(d, c, hi), lerp(d, c, lo), first]];
}

// Slab-only strips and overhead material can carry a full-size outline
// around an otherwise absent building. Use the finished native faces on
// the wall's own level. Recessed theatres also have a verified upper rim.
export function nativeWallSupport(
  areas: FeatureCollection<Polygon | MultiPolygon>,
  local: Local,
  theatreCovers?: FeatureCollection<MultiPolygon>,
  stairs: Feature<Polygon | MultiPolygon>[] = [],
) {
  const levels = new Map<number, Face[]>();
  function index(feature: Feature<Polygon | MultiPolygon>) {
    const id = feature.properties?.levelId;
    if (!Number.isFinite(id)) return;
    const faces = levels.get(id) ?? [];
    levels.set(id, faces);
    const g = feature.geometry;
    for (const poly of g.type === "Polygon" ? [g.coordinates] : g.coordinates) {
      const rings = poly.map((r) => r.map(local));
      // Unassigned slivers left by clipping glazing and slab edges can
      // themselves trace an entire roof. Require appreciable interior
      // width only for those anonymous fragments. A named face or
      // theatre cover keeps its identity even on a narrow landing.
      const anonymous =
        feature.properties?.roomKeys?.length === 0 &&
        !feature.properties.circulation &&
        !feature.properties.walkable;
      if (anonymous) {
        let twiceArea = 0,
          perimeter = 0;
        for (const [i, r] of rings.entries()) {
          let sum = 0;
          for (let j = 0; j < r.length; j++) {
            const a = r[j],
              b = r[(j + 1) % r.length];
            sum += a[0] * b[1] - a[1] * b[0];
            perimeter += Math.hypot(a[0] - b[0], a[1] - b[1]);
          }
          twiceArea += (i === 0 ? 1 : -1) * Math.abs(sum);
        }
        // Minimum 1 m² and a 24 cm strip width (2 * area / perimeter).
        if (twiceArea < 2 || twiceArea < perimeter * 0.24) continue;
      }
      let west = Infinity,
        east = -Infinity,
        south = Infinity,
        north = -Infinity;
      for (const [x, y] of rings[0] ?? []) {
        west = Math.min(west, x);
        east = Math.max(east, x);
        south = Math.min(south, y);
        north = Math.max(north, y);
      }
      faces.push({ rings, west, east, south, north, anonymous });
    }
  }
  for (const f of areas.features) {
    if (f.properties?.nativePhysical && !f.properties.nativeFloor) index(f);
  }
  for (const f of theatreCovers?.features ?? []) index(f);
  // A stair cut can remove the entire landing from the finished face.
  // Admit only the actual same-level treads, never their building bounds.
  for (const f of stairs) {
    const p = f.properties;
    if (p?.nativeFloorBound && !p.overhead) index(f);
  }
  // A detached, unnamed roof or equipment pad can be several metres
  // wide. Only keep anonymous material adjoining occupied floor geometry.
  // Test actual edges so courtyards and concave footprints stay empty.
  for (const [id, faces] of levels) {
    const owned = faces.filter((f) => !f.anonymous);
    levels.set(
      id,
      faces.filter((f) => {
        if (!f.anonymous) return true;
        const r = f.rings[0];
        return r.some((a, i) => {
          const b = r[(i + 1) % r.length];
          return spans(owned, [a, b, b, a], (p) => p).length > 0;
        });
      }),
    );
  }
  return (walls: Feature<MultiPolygon>[]) =>
    walls.flatMap((f) => {
      const p = f.properties;
      if (
        !p ||
        !["wall", "door-panel"].includes(p.kind) ||
        p.roomRim ||
        p.displayOnly ||
        !Number.isFinite(p.levelId)
      )
        return [f];
      const faces = levels.get(p.levelId) ?? [];
      const coordinates = f.geometry.coordinates.flatMap((band) => {
        // Only slice the rectangular fascia format emitted by visitorWallViews.
        if (band.length !== 1 || band[0].length !== 5) return [band];
        const supported = spans(faces, band[0], local);
        if (p.kind === "door-panel") return supported.length > 0 ? [band] : [];
        return supported.map(([lo, hi]) => slice(band, lo, hi));
      });
      if (coordinates.length === 0) return [];
      return [{ ...f, geometry: { ...f.geometry, coordinates } }];
    });
}
