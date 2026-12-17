import { createVisitorPlanner } from "./visitor-network";
import {
  walkway,
  volumeNotice,
  stopNotices,
  roleNotices,
  transferNotices,
  thresholdFlags,
  thresholdLabels,
  caution,
} from "./unbc-policy";
import { atlasTarget, type CampusProfile } from "../indoor-project/campus-link";
import type { IndoorEdge, IndoorNode } from "../indoor-project/contract";

type Point = [number, number, number];
type Place = {
  key: string;
  n: string;
  d: number[];
  doors?: [number, number | null][];
  b: string;
  role: string;
  status: string;
  volumeOnly?: boolean;
  relatedKey?: string;
  hallNotice?: string;
  approachSills?: [number, number, number][];
};
type Transfer = {
  nativeId?: string;
  checked?: boolean;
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
  checked?: boolean;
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
  checkedEdges: Segment[];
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
  measured?: boolean;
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
  const { journey, segments, flights } = createVisitorPlanner(db);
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
    measured = false,
  }: CentralRequest): CentralResponse {
    if (
      !["walk", "nosteps", "strict"].includes(mode) ||
      typeof avoidSills !== "boolean" ||
      typeof measured !== "boolean" ||
      !Array.isArray(closed) ||
      !closed.every((c) => typeof c === "string")
    )
      return { error: "Choose a supported walking preference." };
    const a = indices.get(atlasTarget(from)),
      b = indices.get(atlasTarget(to));
    if (a == null || b == null)
      return { error: "Select two places with mapped campus stops." };
    const p = db.places[a],
      q = db.places[b];
    // References never inherit the nearby stop's eligibility. This check
    // also covers an empty progressive shell requesting a key directly.
    for (const endpoint of [p, q]) {
      if (endpoint.volumeOnly)
        return {
          error: volumeNotice,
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
    for (const [name, stop] of [
      [from, p],
      [to, q],
    ] as const) {
      if (name === walkway.key) {
        if (
          stop.key !== walkway.atlasKey ||
          stop.n !== walkway.number ||
          stop.status !== "Direct" ||
          stop.d.length !== 1 ||
          stop.d[0] !== walkway.station ||
          level(stop.d[0])[0] !== walkway.level
        )
          return {
            error: walkway.moved,
          };
      } else if (stop.n === walkway.number || name === walkway.atlasKey)
        return {
          error: walkway.blocked,
        };
    }
    if (p.d.length === 0 || q.d.length === 0)
      return { error: noPath(p.d.length === 0 ? p : q)! };
    const useMeasured = measured && mode === "walk";
    const trip = journey(p.key, q.key, {
      mode,
      closed,
      avoidSills,
      measured: useMeasured,
    });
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
        journey(p.key, q.key, { mode, closed, measured: useMeasured })
      )
        reason =
          "No route avoids every measured raised threshold for this trip.";
      return { error: noPath(p) ?? noPath(q) ?? reason };
    }
    if (
      (!useMeasured && trip.js.some((j) => segments[j].checked)) ||
      trip.measured.some((i) => !flights.has(i)) ||
      trip.vs.length !== trip.js.length + 1
    )
      throw new Error("This route needs a separate access review.");
    if ((avoidSills || mode === "strict") && trip.sills.length > 0)
      throw new Error("The selected route crosses a measured threshold.");
    const ids = trip.vs.map((v) => "central:" + v);
    const changes: CentralLeg[] = [];
    const warnings = new Set<string>();
    if ([from, to].includes(walkway.key)) warnings.add(walkway.notice);
    for (const endpoint of [p, q]) {
      if (endpoint.hallNotice) warnings.add(endpoint.hallNotice);
      const notice = stopNotices.get(endpoint.n);
      if (notice) warnings.add(notice);
      const role = roleNotices.get(endpoint.role);
      if (role) warnings.add(role);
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
      const flag = thresholdFlags.get(id);
      if (flag && trip.flags.some((f) => f === String(id) || f === flag))
        continue;
      const label = thresholdLabels.get(id) ?? "";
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
          trip.flags.some((t) => [...thresholdFlags.values()].includes(t)))
      )
        continue;
      const text = caution.get(f);
      if (text) warnings.add(text);
      else if (/^\d\d-/.test(f))
        warnings.add("Confirm that the passage at " + f + " is open.");
    }
    const nodes: CentralPath["nodes"] = trip.vs.map((u, i) => ({
      id: ids[i],
      pointFeet: point(u),
      levelId: level(u)[0],
      building: db.buildings[u] || (i === 0 ? p.b : q.b),
      surfaceId: "campus-plane:" + db.v[u][2],
      roomKey: (i === 0 && from) || (i === ids.length - 1 && to) || "",
      kind: "junction",
    }));
    const edges: IndoorEdge[] = trip.js.map((j, i) => {
      const e = segments[j],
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
          id: h.nativeId ?? h.id,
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
        if (h.checked)
          warnings.add(
            "Measured stairs · " +
              h.name +
              ". Confirm public access, door operation and both landings before using this flight.",
          );
        const notice = transferNotices.get(h.id);
        if (notice) warnings.add(notice);
      }
      const nativeId =
        h && /^\d+$/.test(h.nativeId ?? h.id)
          ? Number(h.nativeId ?? h.id)
          : (e.door ?? e.gateEnd);
      return {
        id: "central-edge:" + e.sourceIndex,
        kind: e.k === "sill" ? "door" : e.k,
        from: ids[i],
        to: ids[i + 1],
        pointsFeet: pts,
        lengthMetres: e.m,
        roomKeys: [],
        ...(nativeId ? { nativeElementId: nativeId } : {}),
        ...(h ? { connectorId: h.nativeId ?? h.id } : {}),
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
