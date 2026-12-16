import assert from "node:assert/strict";
import type { CentralData } from "../../app/campus-map/solve";

export type CampusLift = {
  name: string;
  x: number;
  y: number;
  z: number;
  uncertain: boolean;
};

// Each graph edge joins two lobby vertices. A four-level lift can have
// six edges but needs only one symbol per landing. Use the lobby itself,
// never a shaft centre, machine room, or nearby numbered destination.
export function campusLifts(
  graph: Pick<CentralData, "v" | "e" | "t" | "levels">,
  levelIds: readonly number[],
  datum: number,
  model: (feet: [number, number]) => number[],
): CampusLift[] {
  const stops = new Map<string, CampusLift>();
  for (const { k, a, b, change } of graph.e) {
    if (k !== "elevator") continue;
    const lift = change === undefined ? undefined : graph.t[change];
    assert(lift?.k === "elevator" && lift.id && lift.name, "Unbound lift edge");
    for (const node of [a, b]) {
      const [x, y, plane] = graph.v[node];
      const [level, elevation] = graph.levels[plane];
      if (!levelIds.includes(level)) continue;
      const key = lift.id + "/" + node;
      const stop = stops.get(key);
      if (stop) {
        // A warning about the upper landing alone must not hide a
        // confirmed connection between two other floors of this lift.
        stop.uncertain &&= lift.uncertain === true;
        continue;
      }
      const [east, north] = model([x, -y]);
      stops.set(key, {
        name: lift.name,
        x: Math.round(east * 1000),
        y: Math.round((elevation - datum) * 304.8) + 25,
        z: Math.round(-north * 1000),
        uncertain: lift.uncertain === true,
      });
    }
  }
  return [...stops.values()];
}
