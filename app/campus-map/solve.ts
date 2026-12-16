import { createPlanner } from "./planner.js";
import {
  matchesCampusSource,
  type CampusProfile,
} from "../indoor-project/campus-link";
import type { IndoorEdge, IndoorNode } from "../indoor-project/contract";
import manifest from "./manifest.json";

type Point = [number, number, number];
type Place = {
  key: string;
  n: string;
  d: number[];
  b: string;
  role: string;
  status: string;
  volumeOnly?: boolean;
  relatedKey?: string;
  hallNotice?: string;
  approachSills?: [number, number, number][];
};
type Transfer = {
  id: string;
  k: string;
  name: string;
  steps?: number;
  up: number;
  uncertain?: boolean;
  maxGrade?: number;
  gap?: number;
  width?: number;
};
type Segment = {
  a: number;
  b: number;
  m: number;
  sourceIndex: number;
  k: IndoorEdge["kind"] | "sill";
  via?: [number, number][];
  door?: number;
  gateEnd?: number;
  sillMm?: number;
  change?: number;
  z?: number[];
  flags?: string[];
};
export type CentralData = {
  source: unknown;
  graph: string;
  places: Place[];
  v: [number, number, string][];
  e: Segment[];
  t: Transfer[];
  levels: Record<string, [number, number]>;
  reference: number;
  buildings: string[];
};
export type CentralRequest = {
  from: string;
  to: string;
  mode: CampusProfile;
  closed: string[];
  avoidSills?: boolean;
};
export type CentralLeg = {
  name: string;
  id: string;
  rise: number;
  steps?: number;
  from: number;
  to: number;
  fromBuilding: string;
  kind: string;
  uncertain: boolean;
};
export type CentralPath = {
  metres: number;
  nodes: Omit<IndoorNode, "geographic">[];
  edges: IndoorEdge[];
  changes: CentralLeg[];
  warnings: string[];
  fromDoor: boolean;
  toDoor: boolean;
};
export type CentralResponse = { path: CentralPath } | { error: string };
const caution: Record<string, string> = {
  "03-1101": "Confirm passage through 03-1101 before using this door.",
  "05-306": "The 05-306 bridge has a 50 mm threshold at door 1908600.",
  "1951047": "The west entrance to Building 09 has a 50 mm threshold.",
  "2315416": "Door 2315416 has a modeled 50 mm threshold.",
  shutter: "Check that the cafeteria shutter is open.",
  low: "Check for low obstructions and raised thresholds.",
};
function doorOnly(p: Place) {
  return p.role === "Door only";
}
function noPath(p: Place | undefined) {
  if (!p) return "This place has no matching campus stop.";
  if (p.status === "Permission")
    return (
      "The approach to " +
      p.n +
      " requires permission. Choose another entrance or destination."
    );
  if (p.d.length === 0)
    return "No supported hallway stop is available for " + p.n + ".";
  if (p.status === "Local")
    return p.n + " is on a local section with no supported campus link.";
}
export function makeCentralSolver(db: CentralData) {
  if (
    !matchesCampusSource(db.source) ||
    db.graph !== manifest.graph ||
    db.v.length !== manifest.vertices ||
    db.e.length !== manifest.centralEdges
  )
    throw new Error("Campus graph and map revisions do not match.");
  // Native directions have no elevated-access or trial option. A mismatched
  // projection must never introduce a shortcut through a controlled section.
  if (
    db.e.some((e) =>
      [
        "need",
        "option",
        "within",
        "entry",
        "staff",
        "permission",
        "requiresClosed",
      ].some((k) => k in e),
    )
  )
    throw new Error("The walking graph contains a review-only link.");
  const planner = createPlanner(db);
  const indices = new Map(db.places.map((p, i) => [p.key, i]));
  function level(u: number) {
    return db.levels[db.v[u][2]];
  }
  function point(u: number): Point {
    const [x, y] = db.v[u];
    return [x, -y, level(u)[1]];
  }
  return function solve({
    from,
    to,
    mode,
    closed,
    avoidSills = false,
  }: CentralRequest): CentralResponse {
    if (
      !["walk", "nosteps", "strict"].includes(mode) ||
      typeof avoidSills !== "boolean" ||
      !Array.isArray(closed) ||
      !closed.every((c) => typeof c === "string")
    )
      return { error: "Choose a supported walking preference." };
    const a = indices.get(from),
      b = indices.get(to);
    if (a == null || b == null)
      return { error: "Select two places with mapped campus stops." };
    const p = db.places[a],
      q = db.places[b];
    // References never inherit the nearby stop's eligibility. This check
    // also covers an empty progressive shell requesting a key directly.
    for (const endpoint of [p, q]) {
      if (endpoint.volumeOnly)
        return {
          error:
            "06-213 is above the seats here. Select the Floor 2 theatre entrance separately.",
        };
      if (
        endpoint.key.startsWith("approach:") &&
        (endpoint.status !== "Direct" || !endpoint.hallNotice)
      )
        return {
          error:
            "This hallway approach requires permission. No public arrival is available.",
        };
    }
    if ([p, q].some((p) => p.n === "04-445"))
      return { error: "This location is marked non-walkable." };
    if (p.d.length === 0 || q.d.length === 0)
      return { error: noPath(p.d.length === 0 ? p : q)! };
    const trip = planner.journey(a, b, { mode, closed, avoidSills });
    if (!trip) {
      let reason = "No supported walking connection joins these stops.";
      if (closed.length > 0)
        reason = "No central route is available with the selected closures.";
      if (mode === "nosteps")
        reason =
          "No route avoiding stairs and modeled step crossings is available.";
      if (mode === "strict")
        reason = "No connection passes the conservative model checks.";
      if (
        avoidSills &&
        mode !== "strict" &&
        planner.journey(a, b, { mode, closed })
      )
        reason =
          "No route avoids every measured raised threshold for this trip.";
      return { error: noPath(p) ?? noPath(q) ?? reason };
    }
    if (
      trip.options.length > 0 ||
      trip.access.length > 0 ||
      trip.vs.length !== trip.js.length + 1
    )
      throw new Error("This route needs a separate access review.");
    if ((avoidSills || mode === "strict") && trip.sills.length > 0)
      throw new Error("The selected route crosses a measured threshold.");
    const ids = trip.vs.map((v) => "central:" + v);
    const changes: CentralLeg[] = [];
    const warnings = new Set<string>();
    for (const endpoint of [p, q]) {
      if (endpoint.hallNotice) warnings.add(endpoint.hallNotice);
      if (endpoint.n === "10-1513")
        warnings.add(
          "10-1513 refers to the Floor 1 approach to 10-S103. Stop outside the stair door.",
        );
      if (endpoint.role === "Upper hall stop")
        warnings.add(
          "Stop in the upper hall. The slopes to 07-239 are steep and excluded.",
        );
      if (endpoint.role === "Shared area stop")
        warnings.add(
          endpoint.n +
            " is a point in a shared area. No separate room door is required.",
        );
    }
    for (const [endpoint, vertex] of [
      [p, trip.vs[0]],
      [q, trip.vs.at(-1)],
    ] as const) {
      for (const [u, id, mm] of endpoint.approachSills ?? []) {
        if (
          u === vertex &&
          !closed.includes(String(id)) &&
          !trip.doors.includes(id)
        )
          warnings.add(
            endpoint.n +
              " is on the approach side of door " +
              id +
              ". A " +
              mm +
              " mm sill lies beyond the stop.",
          );
      }
    }
    for (const [id, mm] of trip.sills) {
      if (
        [1_908_600, 1_951_047, 2_315_416].includes(id) &&
        trip.flags.some(
          (f) => f === String(id) || (f === "05-306" && id === 1_908_600),
        )
      )
        continue;
      const label = id === 2_463_762 ? " at 08-216" : "";
      warnings.add(
        "Cross a " +
          mm +
          " mm raised threshold" +
          label +
          " at door " +
          id +
          ".",
      );
    }
    if (trip.campusViaUncertainLift)
      warnings.add(
        "Access from the main campus depends on a lift with an unconfirmed landing. Check lift service and the landing before travel.",
      );
    if (trip.local)
      warnings.add("This trip stays in a disconnected section of the floor.");
    if (p.status === "Permission" || q.status === "Permission")
      warnings.add(
        "This trip starts and ends on the same side of a controlled approach. Access to that section requires permission.",
      );
    if (doorOnly(p) || doorOnly(q))
      warnings.add(
        "Use the corridor side of the doorway. No route through the interior or between seating levels has been established.",
      );
    for (const f of trip.flags) {
      if (
        f === "low" &&
        (trip.sills.length > 0 ||
          trip.flags.some((t) => ["05-306", "1951047", "2315416"].includes(t)))
      )
        continue;
      if (caution[f]) warnings.add(caution[f]);
      else if (/^\d\d-/.test(f))
        warnings.add("Confirm that the passage at " + f + " is open.");
    }
    const nodes: CentralPath["nodes"] = trip.vs.map((u, i) => ({
      id: ids[i],
      pointFeet: point(u),
      levelId: level(u)[0],
      building: db.buildings[u] || (i === 0 ? p.b : q.b),
      surfaceId: "campus-plane:" + db.v[u][2],
      roomKey: (i === 0 && p.key) || (i === ids.length - 1 && q.key) || "",
      kind: "junction",
    }));
    const edges: IndoorEdge[] = trip.js.map((j, i) => {
      const e = db.e[j],
        h = e.change == null ? null : db.t[e.change];
      const reverse = e.a !== trip.vs[i];
      const pts: Point[] = [
        point(e.a),
        ...(e.via ?? []).map(
          ([x, y], k): Point => [x, -y, e.z?.[k + 1] ?? level(e.a)[1]],
        ),
        point(e.b),
      ];
      if (reverse) pts.reverse();
      if (h) {
        if (!h.id || h.k !== e.k)
          throw new Error("Unrecognized height change.");
        changes.push({
          name: h.name,
          id: h.id,
          kind: h.k,
          rise: reverse ? -h.up : h.up,
          steps: h.steps,
          from: nodes[i].levelId,
          fromBuilding: nodes[i].building,
          to: nodes[i + 1].levelId,
          uncertain: !!h.uncertain,
        });
        if (h.uncertain)
          warnings.add(
            h.name +
              " has a floor conflict in the source. Verify the landing before travel.",
          );
        if (h.k === "ramp" && h.maxGrade != null) {
          const width =
            h.width == null
              ? ""
              : ", " + Math.round(h.width * 1000) + " mm between rails";
          const joint =
            h.gap == null ? "" : ", " + h.gap.toFixed(2) + " mm joint";
          warnings.add(
            h.name +
              " has a modeled peak grade of " +
              h.maxGrade.toFixed(2) +
              "%" +
              width +
              joint +
              ". Check the slope, clear width and landings on site.",
          );
        }
        if (h.id === "1620957")
          warnings.add(
            "Check both landings on the six curved steps into Building 08. The ramp is beside the stairs.",
          );
        if (h.id === "1949419")
          warnings.add(
            "Check that door 1948987 opens at the foot of the six side steps into 08-S101. Both landings are on Floor 1.",
          );
        if (h.id === "1644499")
          warnings.add(
            "Check the west steps and both landings in Building 09.",
          );
      }
      const nativeId =
        h && /^\d+$/.test(h.id) ? Number(h.id) : (e.door ?? e.gateEnd);
      return {
        id: "central-edge:" + e.sourceIndex,
        kind: e.k === "sill" ? "door" : e.k,
        from: ids[i],
        to: ids[i + 1],
        pointsFeet: pts,
        lengthMetres: e.m,
        roomKeys: [],
        ...(nativeId ? { nativeElementId: nativeId } : {}),
        ...(h ? { connectorId: h.id } : {}),
        accessible:
          e.k === "stairs" || e.k === "local-steps" || e.k === "sill"
            ? "no"
            : "unknown",
        enabled: true,
        evidence: "Campus walking model · " + db.graph,
      };
    });
    return {
      path: {
        metres: trip.m,
        nodes,
        edges,
        changes,
        warnings: [...warnings],
        fromDoor: doorOnly(p),
        toDoor: doorOnly(q),
      },
    };
  };
}
