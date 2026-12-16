import { useEffect, useState } from "react";
import {
  campusFilterNote,
  closedCampusLinks,
  defaultCampusFilters,
  type CampusFilters,
} from "./campus-filters";
import stopKeys from "../campus-map/stops.json";
import type {
  CentralPath,
  CentralLeg,
  CentralResponse,
  CentralRequest,
} from "../campus-map/solve";
import { matchesCampusSource, type CampusProfile } from "./campus-link";
import type { IndoorDataset, IndoorRecord } from "./contract";
import {
  projectNavigationSteps,
  projectFloorName,
  NAVIGATION_STEP_RULES,
  type ProjectStep,
} from "./navigation-steps";
import { geographicPoint } from "./routing";
import type { ProjectRoute } from "./viewer-routing";

const keys = new Set(stopKeys);
export function centralEndpoint(
  place: Pick<IndoorRecord, "key" | "walkable" | "access"> | undefined,
): boolean {
  return (
    !!place && place.walkable && place.access !== "staff" && keys.has(place.key)
  );
}
export function centralProfileFromSearch(search: string): CampusProfile | null {
  const params = new URLSearchParams(search),
    m = params.get("central");
  if (params.getAll("central").length !== 1) return null;
  return m === "walk" || m === "nosteps" || m === "strict" ? m : null;
}
export function centralAvailable(data?: IndoorDataset) {
  return (
    !!data &&
    matchesCampusSource(data.source) &&
    data.boundaryPatchState?.regenerated !== false &&
    data.doorAperturePatchState?.regenerated !== false
  );
}

export type CentralRoute = ProjectRoute & {
  campusChanges: CentralLeg[];
  campusWarnings: string[];
};
export type CentralResult = {
  route: CentralRoute | null;
  error?: string;
  warnings: string[];
};
const failure = (error: string): CentralResult => ({
  route: null,
  error,
  warnings: [],
});
export function toCentralRoute(
  data: IndoorDataset,
  path: CentralPath,
): CentralRoute {
  const nodes = path.nodes.map((n) => ({
    ...n,
    geographic: geographicPoint(data, n.pointFeet),
  }));
  const stop = (index: number) => ({
    mode: "pathway" as const,
    pointFeet: nodes[index].pointFeet,
    levelId: nodes[index].levelId,
    building: nodes[index].building,
  });
  return {
    departure: stop(0),
    arrival: stop(nodes.length - 1),
    nodeIds: nodes.map((n) => n.id),
    reviewedPortalNodes: nodes,
    edges: path.edges,
    paths: path.edges.map((e, i) => ({
      edgeIds: [e.id],
      pointsFeet: e.pointsFeet,
      levelIds: [...new Set([nodes[i].levelId, nodes[i + 1].levelId])],
      centered: !e.connectorId,
    })),
    sourceDistanceMetres: path.metres,
    distanceMetres: path.metres,
    unknownAccessAreas: [
      ...new Set([nodes[0].roomKey, nodes.at(-1)!.roomKey]),
    ].filter(
      (key) =>
        !!key &&
        data.records?.some((r) => r.key === key && r.access === "unknown"),
    ),
    unknownAccessibilityEdges: path.edges.filter(
      (edge) => edge.accessible === "unknown",
    ).length,
    campusChanges: path.changes,
    campusWarnings: path.warnings,
  };
}

/** The host can exclude native stairs, disabled connectors and tested doors.
 * This worker never receives a trial, staff override or corridor grant. */
function requestCentral(
  input: CentralRequest,
  signal: AbortSignal,
): Promise<CentralResponse> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const worker = new Worker(
      new URL("../campus-map/route.worker.ts", import.meta.url),
      { type: "module", name: "campus-central-hallways" },
    );
    const dispose = () => {
      worker.terminate();
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      dispose();
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
    worker.onerror = () => {
      dispose();
      resolve({
        error:
          "Could not load the central route worker. Check this campus package.",
      });
    };
    worker.onmessage = ({ data }: MessageEvent<CentralResponse>) => {
      dispose();
      resolve(data);
    };
    worker.postMessage(input);
  });
}

export function requestCampusPath(
  from: string,
  to: string,
  mode: CampusProfile,
  excluded: readonly number[],
  signal: AbortSignal,
  filters: CampusFilters,
  disabled: Iterable<string> = [],
) {
  const closed = new Set([
    ...excluded.map(String),
    ...closedCampusLinks(filters),
    ...disabled,
  ]);
  return requestCentral(
    {
      from,
      to,
      mode,
      closed: [...closed],
      avoidSills: filters.avoidSills === true,
      ...(filters.measured === true && mode === "walk"
        ? { measured: true }
        : {}),
    },
    signal,
  );
}
export async function routeCentral(
  data: IndoorDataset,
  from: string,
  to: string,
  mode: CampusProfile,
  excluded: readonly number[],
  signal: AbortSignal,
  filters: CampusFilters = defaultCampusFilters,
): Promise<CentralResult> {
  if (!centralAvailable(data))
    return failure("The current project needs its own route network.");
  const closed = new Set<string>();
  if (data.records.length > 0) {
    for (const key of [from, to]) {
      const p = data.records.find((q) => q.key === key);
      if (!centralEndpoint(p))
        return failure(
          "Choose a walkable place with an available central hallway stop. Staff-only spaces and entrances awaiting review are excluded.",
        );
    }
    for (const e of data.edges)
      if (!e.enabled) {
        if (e.nativeElementId) closed.add(String(e.nativeElementId));
        if (e.connectorId) closed.add(e.connectorId);
      }
  }
  const reply = await requestCampusPath(
    from,
    to,
    mode,
    excluded,
    signal,
    filters,
    closed,
  );
  const note = campusFilterNote(mode, filters);
  if ("error" in reply)
    return failure([reply.error, note].filter(Boolean).join(" "));
  if (
    reply.path.nodes.some(
      (n) =>
        !data.nativeLevels.some(
          (l) =>
            l.id === n.levelId &&
            Math.abs(l.elevationFeet - n.pointFeet[2]) < 0.001,
        ),
    )
  )
    return failure(
      "The active floor elevations differ from this campus network.",
    );
  return {
    route: toCentralRoute(data, reply.path),
    warnings: note ? [note, ...reply.path.warnings] : reply.path.warnings,
  };
}
/** At either end of the trip a side passage can have several legs shorter
 * than the heading threshold. Only cue a corner when its immediate and net
 * direction agree, with at least a full heading's displacement to the side.
 * This keeps a short doorway tap or a jog back to the main axis silent. */
function terminalCorners(data: IndoorDataset, steps: ProjectStep[]) {
  type Point = ProjectStep["pointsFeet"][number];
  const span = (a: Point, b: Point) =>
    Math.hypot(b[0] - a[0], b[1] - a[1]) *
    data.alignment.horizontalMetresPerFoot;
  const side = (a: Point, p: Point, b: Point) => {
    const x = p[0] - a[0],
      y = p[1] - a[1],
      u = b[0] - p[0],
      v = b[1] - p[1];
    const cross = x * v - y * u,
      dot = x * u + y * v;
    // Require a pronounced corner between 60 and 120 degrees.
    return Math.abs(cross) < Math.sqrt(3) * Math.abs(dot) || cross === 0
      ? null
      : cross > 0
        ? "left"
        : "right";
  };
  const heading = NAVIGATION_STEP_RULES.headingLegMetres;
  const start = steps[0];
  const first =
    start?.type === "depart" &&
    start.distanceMeters < heading &&
    steps[1]?.type === "turn"
      ? steps[1]
      : start;
  const last = steps.at(-2);
  const split = (step: ProjectStep | undefined, reverse: boolean) => {
    if (
      !step ||
      step.type === "floor-change" ||
      step.networkType === "raised-threshold"
    )
      return;
    const points = reverse ? [...step.pointsFeet].reverse() : step.pointsFeet;
    const j = points.findLastIndex(
      (p, i) => i > 0 && span(points[i - 1], p) >= heading,
    );
    if (j < 1 || j + 2 >= points.length) return;
    const p = points[j],
      before = points[j - 1],
      after = points[j + 1],
      end = points.at(-1)!;
    const bend = side(before, p, after);
    if (
      !bend ||
      span(p, end) < heading ||
      span(p, after) < heading / 2 ||
      bend !== side(before, p, end)
    )
      return;
    const direction = reverse ? (bend === "right" ? "left" : "right") : bend;
    const i = reverse ? points.length - 1 - j : j;
    const tail = step.pointsFeet.slice(i);
    let distance = 0;
    for (let k = 1; k < tail.length; k++)
      distance += span(tail[k - 1], tail[k]);
    step.pointsFeet = step.pointsFeet.slice(0, i + 1);
    step.distanceMeters -= distance;
    steps.splice(steps.indexOf(step) + 1, 0, {
      type: "turn",
      turnKind: "turn",
      turnDirection: direction,
      message: "Turn " + direction,
      levelId: step.levelId,
      building: step.building,
      position: geographicPoint(data, p),
      pointsFeet: tail,
      distanceMeters: distance,
    });
    // A short departure hook can invert a smoothed "left" or "right".
    if (reverse && step !== start && step.type === "turn") {
      const near = side(start.pointsFeet.at(-2)!, end, points.at(-2)!);
      if (near && near !== step.turnDirection) {
        step.turnKind = "turn";
        step.turnDirection = near;
        step.message = "Turn " + near;
      }
    }
  };
  if (steps.at(-1)?.type === "arrive") split(last, false);
  if (start?.type === "depart") split(first, true);
}

/** A straight corridor can contain dozens of short legs where doors join it.
 * Measure its heading as one run. Expand all original points immediately after
 * classifying turns, keeping the saved route and its edge identities intact. */
function centralWalkingSteps(
  data: IndoorDataset,
  route: ProjectRoute,
  departure: string,
  destination: string,
) {
  type Path = ProjectRoute["paths"][number];
  type Point = Path["pointsFeet"][number];
  const paths: Path[] = [];
  const restore = new Map<Point, Point[]>();
  let run: Path | undefined;
  let building: string | undefined;
  for (const [i, path] of route.paths.entries()) {
    const edge = route.edges[i];
    const start = route.reviewedPortalNodes?.[i];
    const [a, b] = path.pointsFeet;
    // Never combine flights, sills, unclassified geometry or curved paths.
    if (
      !start ||
      start.id !== edge?.from ||
      path.edgeIds.length !== 1 ||
      path.edgeIds[0] !== edge.id ||
      !["walk", "door", "opening"].includes(edge.kind) ||
      edge.connectorId ||
      edge.accessible === "no" ||
      path.levelIds.length !== 1 ||
      path.pointsFeet.length !== 2 ||
      path.curveRanges?.length ||
      path.roomCenter ||
      a[2] !== b[2] ||
      route.reviewedDoorSills?.some((s) => s.edgeId === edge.id)
    ) {
      paths.push(path);
      run = undefined;
      continue;
    }
    if (
      run &&
      !start.roomKey &&
      building === start.building &&
      run.levelIds[0] === path.levelIds[0]
    ) {
      const [u, v] = run.pointsFeet;
      const x = v[0] - u[0],
        y = v[1] - u[1],
        dx = b[0] - a[0],
        dy = b[1] - a[1];
      const dot = x * dx + y * dy;
      // Compare directions independently of the lengths. Reversals and
      // corners must start a fresh run, even with identical XY endpoints.
      if (
        a[0] === v[0] &&
        a[1] === v[1] &&
        a[2] === v[2] &&
        dot > 0 &&
        Math.abs(x * dy - y * dx) <= 1e-7 * dot
      ) {
        const end: Point = [...b];
        const original = restore.get(v) ?? [v];
        original.push(b);
        restore.delete(v);
        restore.set(end, original);
        run.edgeIds.push(edge.id);
        run.pointsFeet[1] = end;
        continue;
      }
    }
    building = start.building;
    run = { ...path, edgeIds: [edge.id], pointsFeet: [a, b] };
    paths.push(run);
  }
  const steps = projectNavigationSteps(
    data,
    { ...route, paths },
    departure,
    destination,
  );
  terminalCorners(data, steps);
  for (const step of steps) {
    step.pointsFeet = step.pointsFeet.flatMap((p, i) =>
      i === 0 ? [p] : (restore.get(p) ?? [p]),
    );
  }
  return steps;
}

export function centralStepInstructions(
  data: IndoorDataset,
  route: ProjectRoute,
  departure: string,
  destination: string,
) {
  if (!("campusChanges" in route))
    return projectNavigationSteps(data, route, departure, destination);
  const steps = centralWalkingSteps(data, route, departure, destination);
  const changes = (route as CentralRoute).campusChanges;
  let i = 0;
  for (const step of steps) {
    if (step.type !== "floor-change") continue;
    const change = changes[i++];
    if (!change) continue;
    // Two 1 m rises can otherwise produce identical consecutive directions.
    // Use the same names as the map when a trip has several short flights
    // or several ramps, without treating them as separate campus floors.
    const repeated = changes.some(
      (other) => other !== change && other.kind === change.kind,
    );
    const localName = repeated ? change.name.split(" · ")[1] : undefined;
    const action =
      change.kind === "ramp"
        ? "the " + (localName?.endsWith(" ramp") ? localName : "ramp")
        : change.kind === "elevator"
          ? "the lift"
          : change.steps +
            " " +
            (change.kind === "local-steps" && localName?.endsWith(" steps")
              ? localName
              : "steps");
    const height = Math.abs(change.rise).toFixed(1).replace(/\.0$/, "");
    const floor = projectFloorName(data, change.to);
    // An instruction to climb is read at its foot. Keep the arrival point
    // for the next action. A local rise never changes the campus map.
    step.levelId = change.from;
    step.building = change.fromBuilding;
    const target = step.floorsTraversed === 0 ? "on " + floor : "to " + floor;
    step.message =
      "Take " +
      action +
      " " +
      (change.rise > 0 ? "up" : "down") +
      " " +
      height +
      " m " +
      target +
      ".";
  }
  return steps;
}

export function useCentralRoute(
  data: IndoorDataset | undefined,
  from: string,
  to: string,
  mode: CampusProfile | null,
  excluded: readonly number[],
  filters: CampusFilters = defaultCampusFilters,
) {
  const signature = JSON.stringify([from, to, mode, excluded, filters]);
  const [answer, setAnswer] = useState<{
    data: IndoorDataset;
    signature: string;
    value: CentralResult;
  }>();
  const request = !!data && !!mode && !!from && !!to && from !== to;
  useEffect(() => {
    if (!data || !mode || !request) {
      setAnswer(undefined);
      return;
    }
    const controller = new AbortController();
    const save = (value: CentralResult) => {
      if (!controller.signal.aborted) setAnswer({ data, signature, value });
    };
    void routeCentral(
      data,
      from,
      to,
      mode,
      excluded,
      controller.signal,
      filters,
    )
      .then(save)
      .catch(() =>
        save(
          failure(
            "Central directions could not be calculated. Reopen the matching campus project.",
          ),
        ),
      );
    return () => controller.abort();
  }, [data, mode, signature, from, to, request, excluded, filters]);
  const current =
    request && answer && answer.data === data && answer.signature === signature
      ? answer.value
      : undefined;
  return {
    route: current?.route ?? null,
    calculating: request && !current,
    preparing: false,
    error: current?.error,
    warnings: current?.warnings ?? [],
    reachable: undefined,
    diagnostic: undefined,
    arrivals: undefined,
  };
}
