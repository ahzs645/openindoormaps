import {
  straightFacadeBands,
  type FacadeBands,
  MAX_RETURN_METRES,
} from "./facade-bands";
import pointInPolygon from "@turf/boolean-point-in-polygon";
import type {
  FeatureCollection,
  MultiPolygon,
  MultiLineString,
  Polygon,
  Position,
} from "geojson";
import type { IndoorRecord } from "./contract";
import { EXPOSED_WALL_HEIGHT_METRES } from "./display-geometry";

type Shapes = FeatureCollection<MultiPolygon>;
export interface StaffInset {
  key: string;
  base: number;
  lowerCorners: Position[];
  lowerBase: number;
  lowerLevelId: number;
  neighbours: string[];
  ring: [number, number][];
}
export type RoomOutlines = Map<
  string,
  {
    ring: Position[];
    sharedEdges: MultiPolygon["coordinates"];
  }
>;

// Colour describes use independently of enclosure or access.
export function roomUseColor(name: string, color?: string) {
  if (!color || ["#f5f5f4", "#e9edef", "#eee7d5", "#b8d5a5"].includes(color)) {
    if (/class|lecture|seminar|theatre/i.test(name)) color = "#ffce7c";
    else if (/laboratory|\blab\b|research/i.test(name)) color = "#bba9e6";
    else if (/library|study|reading/i.test(name)) color = "#a1d9bf";
    else if (/meeting|conference|lounge/i.test(name)) color = "#ffdb95";
    else if (/office|admin/i.test(name)) color = "#c9b9ed";
    else color = "#f1f2f4";
  }
  return color;
}

// Use only prepared, closed volumes. A floor face, pin or door on its own
// cannot turn an open area into a room. Keep original rings and height cuts.
export function closedRoomBlocks(
  rooms: Shapes,
  records: readonly Pick<IndoorRecord, "key" | "name">[],
): Shapes {
  const names = new Map(records.map((r) => [r.key, r.name]));
  return {
    ...rooms,
    features: rooms.features.flatMap((feature) => {
      const p = feature.properties;
      if (
        !p ||
        p.circulation ||
        p.restricted ||
        p.access === "staff" ||
        p.boundaryReviewRequired ||
        p.displayOnly ||
        p.boundarySource === "prepared-native-fixture" ||
        !(p.height > (p.base ?? 0))
      )
        return [];
      const name = names.get(p.key) ?? "";
      const color = roomUseColor(name, p.color);
      return [{ ...feature, properties: { ...p, color } }];
    }),
  };
}

// When a named room has one source floor below its entry level, expose
// the drop without certifying a closed volume or inventing stairs or tiers.
// Original identities, navigation endpoints and elevations stay untouched.
export function recessedAreas(
  areas: FeatureCollection<Polygon | MultiPolygon>,
  records: readonly Pick<IndoorRecord, "key" | "levelId">[],
  data: {
    nativeLevels: readonly { id: number; elevationFeet: number }[];
    alignment: { verticalMetresPerFoot: number };
  },
  blocks: Shapes,
) {
  const levelZ = new Map(data.nativeLevels.map((l) => [l.id, l.elevationFeet]));
  const entries = new Map(records.map((r) => [r.key, levelZ.get(r.levelId)]));
  const exclude = new Set(blocks.features.map((f) => f.properties?.key));
  const seen = new Set<string>();
  for (const { properties: p } of areas.features) {
    if (!p?.key) continue;
    if (seen.has(p.key)) exclude.add(p.key);
    seen.add(p.key);
  }
  const drops = new Map<string, { metres: number; centre?: number[] }>();
  const features = areas.features.map((f) => {
    const p = f.properties;
    if (
      !p?.nativePhysical ||
      p.boundarySource !== "source-native-face" ||
      p.placeCount !== 1 ||
      exclude.has(p.key) ||
      p.circulation ||
      p.restricted ||
      p.access === "staff" ||
      !p.nativeBoundaryPartsFeet?.length ||
      !Number.isFinite(p.base) ||
      !Number.isFinite(p.elevationFeet)
    )
      return f;
    const entry = entries.get(p.key);
    if (entry === undefined) return f;
    const metres =
      (entry - p.elevationFeet) * data.alignment.verticalMetresPerFoot;
    if (!(metres > 0.05)) return f;
    // The saved plan label may be on the high door edge. Centre the
    // billboard only when the midpoint lies inside the rendered area.
    const points =
      f.geometry.type === "Polygon"
        ? f.geometry.coordinates[0]
        : f.geometry.coordinates.flatMap((part) => part[0]);
    let left = Infinity,
      bottom = Infinity,
      right = -Infinity,
      top = -Infinity;
    for (const [x, y] of points) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      bottom = Math.min(bottom, y);
      top = Math.max(top, y);
    }
    const centre = [(left + right) / 2, (bottom + top) / 2];
    drops.set(p.key, {
      metres,
      centre: pointInPolygon(centre, f) ? centre : undefined,
    });
    return { ...f, properties: { ...p, recessTop: p.base + metres } };
  });
  return { areas: drops.size > 0 ? { ...areas, features } : areas, drops };
}

// Rasterize the *union* of native slab cuts, never the outlines of the
// individual rooms. Keep the supporting level of each occupied cell for
// resolving coincident sections. No grid vertices enter the rendered mesh.
function floorMask(floor: FeatureCollection<MultiPolygon | Polygon>) {
  const slabs = floor.features.filter((f) => f.properties?.nativeFloor);
  const levels = new Map<number, number>();
  const rings = slabs.flatMap(({ properties, geometry }) => {
    const id = properties?.levelId;
    if (!levels.has(id)) levels.set(id, levels.size + 2);
    const parts =
      geometry.type === "Polygon"
        ? [geometry.coordinates]
        : geometry.coordinates;
    // Inner holes such as stairwells do not form exterior walls.
    return parts
      .filter((part) => part[0]?.length >= 3)
      .map((part) => ({ ring: part[0], level: levels.get(id)! }));
  });
  if (rings.length === 0) return;
  let west = Infinity,
    south = Infinity,
    east = -Infinity,
    north = -Infinity;
  for (const { ring } of rings)
    for (const [lng, lat] of ring) {
      west = Math.min(west, lng);
      south = Math.min(south, lat);
      east = Math.max(east, lng);
      north = Math.max(north, lat);
    }
  const dy = 111_320,
    dx = dy * Math.cos(((north + south) * Math.PI) / 360);
  const spanX = (east - west) * dx,
    spanY = (north - south) * dy;
  if (!(spanX > 0 && spanY > 0)) return;
  // About 20 cm per cell, with a hard bound for unusually large maps.
  const cell = Math.max(0.2, spanX / 2048, spanY / 2048);
  const width = Math.ceil(spanX / cell) + 12,
    height = Math.ceil(spanY / cell) + 12;
  const x = (p: Position) => ((p[0] - west) * dx) / cell + 6;
  const y = (p: Position) => ((p[1] - south) * dy) / cell + 6;
  const mask = new Uint16Array(width * height);
  // Fill each slab separately to union overlaps. Ignore interior cutouts
  // such as lift shafts and stairwells when identifying the exterior.
  for (const { ring, level } of rings) {
    const rows = new Map<number, number[]>();
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i],
        b = ring[(i + 1) % ring.length];
      const ay = y(a),
        by = y(b),
        ax = x(a),
        bx = x(b);
      for (
        let row = Math.ceil(Math.min(ay, by));
        row < Math.max(ay, by);
        row++
      ) {
        const crossings = rows.get(row) ?? [];
        crossings.push(ax + ((bx - ax) * (row - ay)) / (by - ay));
        rows.set(row, crossings);
      }
    }
    for (const [row, crossings] of rows) {
      crossings.sort((a, b) => a - b);
      for (let i = 1; i < crossings.length; i += 2)
        mask.fill(
          level,
          row * width + Math.ceil(crossings[i - 1]),
          row * width + Math.ceil(crossings[i]),
        );
    }
  }
  // Connected exterior only. A gap between two closed rooms is interior.
  const queue = new Uint32Array(mask.length);
  let head = 0,
    tail = 0;
  const visit = (i: number) => {
    if (mask[i] === 0) {
      mask[i] = 1;
      queue[tail++] = i;
    }
  };
  visit(0);
  while (head < tail) {
    const i = queue[head++];
    if (i % width) visit(i - 1);
    if (i % width !== width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i + width < mask.length) visit(i + width);
  }
  const radius = Math.max(1, Math.round(0.6 / cell));
  function sample(ring: Position[], levelId: number) {
    let longest = 0,
      cx = 0,
      cy = 0;
    for (let i = 1; i < ring.length; i++) {
      const ax = x(ring[i - 1]),
        ay = y(ring[i - 1]),
        bx = x(ring[i]),
        by = y(ring[i]);
      const length = (bx - ax) ** 2 + (by - ay) ** 2;
      if (length > longest) {
        longest = length;
        cx = Math.round((ax + bx) / 2);
        cy = Math.round((ay + by) / 2);
      }
    }
    if (
      cx < radius ||
      cx >= width - radius ||
      cy < radius ||
      cy >= height - radius
    )
      return 0;
    const i = cy * width + cx,
      level = levels.get(levelId);
    let support = 0;
    let otherSlab = mask[i] > 1;
    if (mask[i] === level) support++;
    for (const step of [1, width, width + 1, width - 1]) {
      const a = mask[i - radius * step],
        b = mask[i + radius * step];
      if (a > 1 || b > 1) otherSlab = true;
      if (a === level) support++;
      if (b === level) support++;
    }
    // No evidence in a void is inconclusive. A different slab beside
    // the cut, with no support at its assigned height, is a conflict.
    return support === 0 && otherSlab ? -1 : support;
  }
  // Trace native slab outlines at their own elevation. A single low fascia
  // takes the place of frame, column and glazing sections. Cut the run at
  // real door footprints, including blocked doors, irrespective of access.
  function facade(
    lines: FeatureCollection<MultiLineString>,
    doors: FeatureCollection<Polygon>,
    rims?: FeatureCollection<MultiLineString>,
    insets: StaffInset[] = [],
  ) {
    // The grid only finds candidates. Cut each supported run at the actual
    // door span, not the padded search box. A door need not be routable.
    type Door = (typeof doors.features)[number];
    const openings = new Map<number, Door[]>();
    const roomOutlines: RoomOutlines = new Map();
    const panels: Shapes = { type: "FeatureCollection", features: [] };
    for (const f of doors.features) {
      const pts = f.geometry.coordinates[0];
      if (!pts?.length) continue;
      const xs = pts.map(x),
        ys = pts.map(y);
      const left = Math.max(0, Math.floor(Math.min(...xs)) - 1),
        right = Math.min(width, Math.ceil(Math.max(...xs)) + 2);
      if (left >= right) continue;
      for (
        let r = Math.max(0, Math.floor(Math.min(...ys)) - 1);
        r <= Math.min(height - 1, Math.ceil(Math.max(...ys)) + 1);
        r++
      )
        for (let i = r * width + left; i < r * width + right; i++) {
          const found = openings.get(i);
          if (found) found.push(f);
          else openings.set(i, [f]);
        }
    }
    const features: Shapes["features"] = [];
    // Join a recessed room to an existing facade or shared return. Only
    // presentation outlines snap. The original slab and door rings stay put.
    const runs: {
      a: Position;
      b: Position;
      base: number;
      exterior: boolean;
    }[] = [];
    const nearest = (
      q: Position,
      base: number,
      limit: number,
      exteriorOnly = false,
    ) => {
      let best = q;
      for (const { a, b, base: z, exterior } of runs) {
        if (exteriorOnly && !exterior) continue;
        if (Math.abs(z - base) > 0.001) continue;
        const vx = (b[0] - a[0]) * dx,
          vy = (b[1] - a[1]) * dy;
        const wx = (q[0] - a[0]) * dx,
          wy = (q[1] - a[1]) * dy;
        if (
          Math.abs(wx) > Math.abs(vx) + limit ||
          Math.abs(wy) > Math.abs(vy) + limit
        )
          continue;
        const t = Math.max(
          0,
          Math.min(1, (wx * vx + wy * vy) / (vx * vx + vy * vy)),
        );
        const distance = Math.hypot(wx - t * vx, wy - t * vy);
        if (distance < limit) {
          limit = distance;
          best = [a[0] + (t * vx) / dx, a[1] + (t * vy) / dy];
        }
      }
      return best;
    };
    const joinLimit = 0.65;
    const distance = (a: Position, b: Position) =>
      Math.hypot((a[0] - b[0]) * dx, (a[1] - b[1]) * dy);
    const snapRim = (q: Position, base: number) => {
      // A projection onto just one side of a corner leaves a triangular
      // sliver on the other. Prefer a real turn where two runs meet.
      const nearby = runs.filter(
        (run) =>
          Math.abs(run.base - base) < 0.001 &&
          (distance(q, run.a) < joinLimit || distance(q, run.b) < joinLimit),
      );
      let best: Position | undefined,
        limit = joinLimit;
      for (const { a, b } of nearby) {
        if (distance(q, b) >= limit) continue;
        const angle = Math.atan2((b[1] - a[1]) * dy, (b[0] - a[0]) * dx);
        if (
          nearby.some(
            (next) =>
              distance(next.a, b) < 0.02 &&
              Math.abs(
                Math.sin(
                  angle -
                    Math.atan2(
                      (next.b[1] - next.a[1]) * dy,
                      (next.b[0] - next.a[0]) * dx,
                    ),
                ),
              ) > 0.1,
          )
        ) {
          best = b;
          limit = distance(q, b);
        }
      }
      return best ?? nearest(q, base, joinLimit);
    };
    for (const f of [...lines.features, ...(rims?.features ?? [])]) {
      const p = f.properties;
      if (!p || !Number.isFinite(p.base)) continue;
      const rim = !p.nativeFloor && rims?.features.includes(f);
      if (!p.nativeFloor && !rim) continue;
      const level = levels.get(p.levelId);
      const lower = rim ? levels.get(p.lowerLevelId) : undefined;
      if (level === undefined) continue;
      const newRuns: typeof runs = [];
      const coordinates: MultiPolygon["coordinates"] = [];
      for (const sourceRing of f.geometry.coordinates) {
        const joinable: FacadeBands = new Map();
        const ring = rim
          ? sourceRing.map((q) => snapRim(q, p.base))
          : sourceRing;
        // Use exactly the same joined line for the facade, door panels and
        // room fill. The upper entrance can extend past the lower slab.
        const sharedEdges: MultiPolygon["coordinates"] = [];
        if (rim && p.key) roomOutlines.set(p.key, { ring, sharedEdges });
        for (let j = 1; j < ring.length; j++) {
          const a = ring[j - 1],
            b = ring[j];
          const vx = (b[0] - a[0]) * dx,
            vy = (b[1] - a[1]) * dy;
          const length = Math.hypot(vx, vy);
          if (length < 0.035) continue;
          const steps = Math.ceil(length / cell);
          const point = (along: number, across: number): Position => [
            a[0] + (along * vx - across * vy) / length / dx,
            a[1] + (along * vy + across * vx) / length / dy,
          ];
          // Do not stack another band over an existing shared boundary.
          if (
            rim &&
            [0.1, 0.5, 0.9].every((t) => {
              const q = point(t * length, 0);
              return nearest(q, p.base, 0.25) !== q;
            })
          ) {
            // The facade already supplies this wall. Keep a narrow band to
            // finish the visible ledge above the retaining face in Steps.
            const margin = joinLimit;
            const corner = point(-margin, -margin);
            sharedEdges.push([
              [
                corner,
                point(length + margin, -margin),
                point(length + margin, margin),
                point(-margin, margin),
                corner,
              ],
            ]);
            continue;
          }
          const cellAt = (along: number, offset: number) => {
            const q = point(along, offset);
            return Math.round(y(q)) * width + Math.round(x(q));
          };
          const exterior = (l: number, r: number) =>
            (l === 1 && r === level) || (r === 1 && l === level);
          // The last sample at a shallow return can round onto the next
          // edge. Recheck a quarter step inside that same end cell only
          // when both sides agree. Reject voids, other levels and doors.
          const supportedEnd = (k: number, direction: number) => {
            const mid = ((k + 0.5) * length) / steps;
            const side = mask[cellAt(mid, cell)];
            if (
              (side !== 1 && side !== level) ||
              side !== mask[cellAt(mid, -cell)] ||
              openings.has(cellAt(mid, 0))
            )
              return false;
            const at = mid + (direction * 0.25 * length) / steps;
            return (
              !openings.has(cellAt(at, 0)) &&
              exterior(mask[cellAt(at, cell)], mask[cellAt(at, -cell)])
            );
          };
          const candidates = new Set<Door>();
          let start = -1;
          for (let k = 0; k <= steps; k++) {
            const mid = ((k + 0.5) * length) / steps;
            const i = cellAt(mid, 0);
            const l = mask[cellAt(mid, cell)],
              r = mask[cellAt(mid, -cell)];
            if (
              k < steps &&
              (rim
                ? l === level ||
                  r === level ||
                  mask[i] === level ||
                  (lower !== undefined &&
                    (l === lower || r === lower || mask[i] === lower))
                : exterior(l, r))
            ) {
              if (start < 0) start = k;
              const nearby = openings.get(i);
              if (nearby)
                for (const door of nearby) {
                  const doorLevel = door.properties?.levelId;
                  if (doorLevel === undefined || doorLevel === p.levelId)
                    candidates.add(door);
                }
            } else if (start >= 0) {
              const from = (start * length) / steps,
                to = (k * length) / steps;
              if (rims?.features.length)
                newRuns.push({
                  a: point(from, 0),
                  b: point(to, 0),
                  exterior: !rim,
                  base: p.base,
                });
              const cuts = [...candidates]
                .flatMap((door) => {
                  const along: number[] = [],
                    across: number[] = [];
                  for (const q of door.geometry.coordinates[0]) {
                    const wx = (q[0] - a[0]) * dx,
                      wy = (q[1] - a[1]) * dy;
                    along.push((wx * vx + wy * vy) / length);
                    across.push((vx * wy - vy * wx) / length);
                  }
                  const left = Math.min(...along),
                    right = Math.max(...along);
                  const near = Math.min(...across),
                    far = Math.max(...across);
                  // The simplified room edge may follow the inside of a jamb.
                  // Exclude perpendicular returns and unrelated nearby doors.
                  if (
                    near > 0.25 ||
                    far < -0.25 ||
                    right - left < far - near ||
                    left >= to ||
                    right <= from
                  )
                    return [];
                  return [
                    {
                      door,
                      left: Math.max(left, from),
                      right: Math.min(right, to),
                    },
                  ];
                })
                .sort((a, b) => a.left - b.left);
              const band = (lo: number, hi: number, half: number) => {
                const corner = point(lo, -half);
                return [
                  [
                    corner,
                    point(hi, -half),
                    point(hi, half),
                    point(lo, half),
                    corner,
                  ],
                ];
              };
              let cursor = from;
              for (const { door, left, right } of cuts) {
                if (right <= cursor) continue;
                if (left > cursor)
                  coordinates.push(
                    band(
                      cursor === from ? cursor - 0.095 : cursor,
                      left,
                      0.095,
                    ),
                  );
                // Visual door leaf only. Never attach graph or picking IDs.
                panels.features.push({
                  type: "Feature",
                  properties: {
                    kind: "door-panel",
                    // The precision wall material shares this per-feature
                    // tint with glazing. Keep the plan renderer unchanged.
                    nativeWindowColor:
                      door.properties?.state === "closed"
                        ? "#b76155"
                        : "#83b9eb",
                    levelId: p.levelId,
                    base: p.base,
                    height: p.base + EXPOSED_WALL_HEIGHT_METRES,
                    state: door.properties?.state,
                    sourceDoor: door.properties?.id,
                  },
                  geometry: {
                    type: "MultiPolygon",
                    coordinates: [band(Math.max(left, cursor), right, 0.075)],
                  },
                });
                cursor = right;
              }
              // Only simplify after support and opening checks. Keep the
              // actual runs for snapping theatre rims and entrance panels.
              if (
                !rim &&
                candidates.size === 0 &&
                (start === 0 || (start === 1 && supportedEnd(0, 1))) &&
                (k === steps || (k === steps - 1 && supportedEnd(k, -1)))
              )
                joinable.set(j - 1, band(from - 0.095, to + 0.095, 0.095));
              else if (cursor < to)
                coordinates.push(
                  band(
                    cursor === from ? cursor - 0.095 : cursor,
                    to + 0.095,
                    0.095,
                  ),
                );
              candidates.clear();
              start = -1;
            } else if (
              !rim &&
              k === 0 &&
              length <= MAX_RETURN_METRES &&
              (l === 1 || l === level) &&
              l === r &&
              (mask[i] === 1 || mask[i] === level) &&
              !openings.has(i)
            ) {
              // Preserve a sub-cell turn for alignment only. It cannot
              // create a wall or span a missing section along the facade.
              joinable.set(j - 1, null);
            }
          }
        }
        for (const part of straightFacadeBands(ring, joinable, dx, dy))
          coordinates.push(part);
      }
      for (const run of newRuns) runs.push(run);
      if (coordinates.length > 0)
        features.push({
          type: "Feature",
          geometry: { type: "MultiPolygon", coordinates },
          properties: {
            levelId: p.levelId,
            kind: "wall",
            ...(rim ? { roomRim: p.key } : {}),
            base: p.base,
            height: p.base + EXPOSED_WALL_HEIGHT_METRES,
          },
        });
    }
    // A lower staff room between theatres may share a schematic outline.
    // Follow only existing corners and runs. Never bridge an open passage.
    for (const inset of insets) {
      if (!inset.neighbours.every((key) => roomOutlines.has(key))) continue;
      const corners = inset.neighbours.flatMap(
        (key) => roomOutlines.get(key)!.ring,
      );
      if (corners.length === 0) continue;
      const closestCorner = (q: Position, points: Position[]) =>
        points.reduce((a, b) => (distance(q, a) < distance(q, b) ? a : b));
      const ring: Position[] = [];
      for (const q of inset.ring) {
        const corner = closestCorner(q, corners);
        if (distance(q, corner) <= joinLimit && corner !== ring.at(-1))
          ring.push(corner);
      }
      if (ring.length > 1 && ring[0] !== ring.at(-1)) ring.push(ring[0]);
      if (ring.length < 4) continue;
      const retaining: MultiPolygon["coordinates"] = [];
      const supported = ring.slice(1).every((b, i) => {
        const a = ring[i],
          length = distance(a, b),
          count = Math.ceil(length / cell);
        let outside = length > 0 && inset.base > inset.lowerBase;

        for (let j = 0; j < count; j++) {
          const t = (j + 0.5) / count;
          const q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          if (nearest(q, inset.base, 0.25) === q) return false;
          if (
            outside &&
            (nearest(q, inset.base, 0.25, true) === q ||
              nearest(q, inset.lowerBase, 0.25, true) !== q)
          )
            outside = false;
        }
        // Continue just the exposed facade below the entry plane. The
        // two adjoining theatre sides already have their own retaining faces.
        if (outside && inset.lowerCorners.length > 0) {
          // The low slab can be set back from the facade. Join the actual
          // lower corners so the side stays flush with both neighbours.
          const u = closestCorner(a, inset.lowerCorners),
            v = closestCorner(b, inset.lowerCorners);
          const span = distance(u, v);
          if (
            span > 0 &&
            distance(u, a) <= joinLimit &&
            distance(v, b) <= joinLimit
          ) {
            const nx = (-(v[1] - u[1]) * dy) / span,
              ny = ((v[0] - u[0]) * dx) / span;
            const inward = inset.ring.reduce(
              (sum, q) =>
                sum + (q[0] - u[0]) * dx * nx + (q[1] - u[1]) * dy * ny,
              0,
            );
            const width = Math.sign(inward) * 0.095;
            const inner = (q: Position) => [
              q[0] + (nx * width) / dx,
              q[1] + (ny * width) / dy,
            ];
            if (width !== 0) retaining.push([[u, v, inner(v), inner(u), u]]);
          }
        }
        return true;
      });
      if (!supported) continue;
      roomOutlines.set(inset.key, { ring, sharedEdges: [] });
      if (retaining.length > 0)
        features.push({
          type: "Feature",
          properties: {
            displayOnly: true,
            kind: "wall",
            levelId: inset.lowerLevelId,
            base: inset.lowerBase,
            height: inset.base,
          },
          geometry: { type: "MultiPolygon", coordinates: retaining },
        });
    }
    return {
      exterior: { type: "FeatureCollection" as const, features },
      panels,
      roomOutlines,
    };
  }
  return { sample, facade };
}

// Stable wall geometry already separates disjoint bodies into individual
// features. Some prepared repairs reuse IDs for unrelated shapes, and some
// identical section cuts have different IDs. Compare the actual polygons,
// including holes, and prefer the cut touching the most slab on its level.
export function visitorWallViews(
  walls: Shapes,
  floor: FeatureCollection<MultiPolygon | Polygon>,
  outline: {
    lines: FeatureCollection<MultiLineString>;
    doors: FeatureCollection<Polygon>;
    rims?: FeatureCollection<MultiLineString>;
    insets?: StaffInset[];
  },
) {
  const empty: Shapes = { type: "FeatureCollection", features: [] };
  const grid = walls.features.length > 0 && floorMask(floor);
  if (!grid)
    return {
      detailed: walls,
      exterior: empty,
      panels: empty,
      roomOutlines: new Map() as RoomOutlines,
    };
  const owners = new Map<
    string,
    { feature: Shapes["features"][number]; support: number }
  >();
  const hidden = new Set<Shapes["features"][number]>();
  for (const f of walls.features) {
    const p = f.properties;
    if (
      !p?.nativePhysical ||
      !Number.isFinite(p.levelId) ||
      !f.geometry.coordinates[0]?.[0]
    )
      continue;
    const support = grid.sample(f.geometry.coordinates[0][0], p.levelId);
    if (support < 0) {
      hidden.add(f);
      continue;
    }
    const key = p.kind + JSON.stringify(f.geometry.coordinates);
    const prev = owners.get(key);
    if (
      !prev ||
      support > prev.support ||
      (support === prev.support && p.base > prev.feature.properties?.base)
    ) {
      if (prev) hidden.add(prev.feature);
      owners.set(key, { feature: f, support });
    } else hidden.add(f);
  }
  const detailed =
    hidden.size > 0
      ? { ...walls, features: walls.features.filter((f) => !hidden.has(f)) }
      : walls;
  return {
    detailed,
    ...grid.facade(outline.lines, outline.doors, outline.rims, outline.insets),
  };
}
