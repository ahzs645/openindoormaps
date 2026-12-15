import { campusFloorForLevels } from "./campus-link";
import type { CentralRoute } from "./central-routing";
import type { ProjectRoute } from "./routing";

/** On an itinerary the boarding side has one direction. The opposite
 * landing is still available to inspect without proposing a U-turn. */
export function asItinerary(route?: ProjectRoute | null): CentralRoute | null {
  return route && "campusChanges" in route && Array.isArray(route.campusChanges)
    ? (route as CentralRoute)
    : null;
}
export function journeyLabel(
  route: CentralRoute | null,
  id: string,
  level: number,
) {
  if (!route) return;
  const c = route.campusChanges.find(
    (step) => step.id === id && step.from === level,
  );
  if (!c) return;
  const a = campusFloorForLevels([c.from]),
    b = campusFloorForLevels([c.to]);
  if (!a || !b || !Number.isFinite(c.rise) || c.rise === 0) return;
  const name =
    c.kind === "ramp"
      ? "Ramp"
      : c.kind === "elevator"
        ? "Lift"
        : c.steps
          ? c.steps + " steps"
          : "Stairs";
  const direction = c.rise > 0 ? "Up" : "Down";
  const body =
    direction +
    " " +
    Number(Math.abs(c.rise).toFixed(3)) +
    " m" +
    (a === b ? " on " : " to ") +
    "Floor " +
    b;
  const label = name + " · " + body;
  return {
    direction,
    label,
    detail:
      name +
      " · " +
      (a === b ? "Stay on Floor " + a : "From Floor " + a) +
      "\n" +
      body,
  };
}
