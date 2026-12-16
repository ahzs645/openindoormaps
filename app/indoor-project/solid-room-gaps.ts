import contains from "@turf/boolean-point-in-polygon";
import pc, { type MultiPolygon as Parts, type Pair } from "polygon-clipping";
import type { FeatureCollection, MultiPolygon } from "geojson";

type Shapes = FeatureCollection<MultiPolygon>;

// Each wall is an ordered rectangle. Test the opposite long sides away
// from the overlapping ends at corners, including diagonal junctions.
function sharedBand(band: Parts[number], owner: Parts, other: Parts) {
  if (band.length !== 1 || band[0].length !== 5) return false;
  const [a, b, c, d] = band[0];
  const mix = (p: Pair, q: Pair, t: number): Pair => [
    p[0] + (q[0] - p[0]) * t,
    p[1] + (q[1] - p[1]) * t,
  ];
  const inside = (q: Pair, coordinates: Parts) =>
    contains(
      q,
      { type: "MultiPolygon", coordinates },
      { ignoreBoundary: true },
    );
  const left = mix(a, b, 0.5),
    right = mix(d, c, 0.5);
  const leftOwner = inside(left, owner),
    rightOwner = inside(right, owner);
  if (
    leftOwner === rightOwner ||
    leftOwner === inside(left, other) ||
    rightOwner === inside(right, other)
  )
    return false;
  // The full span between the two sides must be backed by the two
  // footprints. Never bridge a void or an intervening corridor.
  const dx = Math.cos((a[1] * Math.PI) / 180);
  const distance = (p: Pair, q: Pair) =>
    Math.hypot((p[0] - q[0]) * dx, p[1] - q[1]);
  const end = Math.min(0.35, (2 * distance(a, d)) / distance(a, b));
  const core = [
    [mix(a, b, end), mix(b, a, end), mix(c, d, end), mix(d, c, end)],
  ];
  return pc.difference(core, owner, other).length === 0;
}

// Only remove a partition if both neighbours can give up their half of
// the same strip. Leave the original wall set intact for the stepped view.
export function solidRoomGaps(rooms: Shapes, walls: Shapes) {
  const unchanged = { rooms, walls, dividers: 0 };
  if (rooms.features.length < 2) return unchanged;
  const cuts = new Map<string, Parts>();
  let dividers = 0;
  try {
    const remaining = walls.features.flatMap((wall) => {
      const key = wall.properties?.roomRim;
      if (!key || wall.properties?.levelId == null) return [wall];
      const level = wall.properties.levelId;
      const peers = rooms.features.filter(
        (f) => f.properties?.levelId === level,
      );
      const owner = peers.find((f) => f.properties?.key === key);
      if (!owner) return [wall];
      const coordinates = wall.geometry.coordinates.filter((part) => {
        const band = part as Parts[number];
        const neighbour = peers.find(
          (f) =>
            f !== owner &&
            sharedBand(
              band,
              owner.geometry.coordinates as Parts,
              f.geometry.coordinates as Parts,
            ),
        );
        if (!neighbour) return true;
        for (const id of [key, neighbour.properties!.key]) {
          if (!cuts.has(id)) cuts.set(id, []);
          cuts.get(id)!.push(band);
        }
        dividers++;
        return false;
      });
      if (coordinates.length === 0) return [];
      return coordinates.length === wall.geometry.coordinates.length
        ? [wall]
        : [{ ...wall, geometry: { ...wall.geometry, coordinates } }];
    });
    if (dividers === 0) return unchanged;
    const floors: Shapes["features"] = [];
    const blocks = rooms.features.map((room) => {
      const p = room.properties!;
      const bands = cuts.get(p.key);
      if (!bands) return room;
      const source = room.geometry.coordinates as Parts;
      const gap = pc.intersection(source, pc.union(bands));
      const coordinates = pc.difference(source, gap);
      if (gap.length === 0 || coordinates.length !== source.length)
        throw new Error("Incomplete divider cut");
      // Only expose the floor under the removed wall. A deep recess
      // underneath would otherwise show through the slot at high pitch.
      const floor = p.access === "staff" ? p.base : p.base + 0.025;
      floors.push({
        type: "Feature",
        properties: {
          displayOnly: true,
          base: floor,
          height: floor,
          color: "#f7f7f5",
        },
        geometry: { type: "MultiPolygon", coordinates: gap },
      });
      return { ...room, geometry: { ...room.geometry, coordinates } };
    });
    return {
      rooms: { ...rooms, features: [...blocks, ...floors] },
      walls: { ...walls, features: remaining },
      dividers,
    };
  } catch {
    // Never omit a wall when any of its adjoining covers could not be cut.
    return unchanged;
  }
}
