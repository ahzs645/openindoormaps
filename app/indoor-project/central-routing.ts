import { useEffect, useState } from "react";
import stopKeys from "../campus-map/stops.json";
import type {
  CentralPath,
  CentralLeg,
  CentralResponse,
  CentralRequest,
} from "../campus-map/solve";
import { matchesCampusSource, type CampusProfile } from "./campus-link";
import type { IndoorDataset, IndoorRecord } from "./contract";
import { projectNavigationSteps, projectFloorName } from "./navigation-steps";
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

/** The closed list is built by the host from actual stair exclusions.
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

export async function routeCentral(
  data: IndoorDataset,
  from: string,
  to: string,
  mode: CampusProfile,
  excluded: readonly number[],
  signal: AbortSignal,
): Promise<CentralResult> {
  if (!centralAvailable(data))
    return failure("The current project needs its own route network.");
  const closed = new Set(excluded.map(String));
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
  const reply = await requestCentral(
    { from, to, mode, closed: [...closed] },
    signal,
  );
  if ("error" in reply) return failure(reply.error);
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
    warnings: reply.path.warnings,
  };
}
export function centralStepInstructions(
  data: IndoorDataset,
  route: ProjectRoute,
  departure: string,
  destination: string,
) {
  const steps = projectNavigationSteps(data, route, departure, destination);
  if (!("campusChanges" in route)) return steps;
  const changes = (route as CentralRoute).campusChanges;
  let i = 0;
  for (const step of steps) {
    if (step.type !== "floor-change") continue;
    const change = changes[i++];
    if (!change) continue;
    const action =
      change.kind === "ramp"
        ? "the ramp"
        : change.kind === "elevator"
          ? "the lift"
          : change.steps + " steps";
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
) {
  const signature = JSON.stringify([from, to, mode, excluded]);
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
    void routeCentral(data, from, to, mode, excluded, controller.signal)
      .then(save)
      .catch(() =>
        save(
          failure(
            "Central directions could not be calculated. Reopen the matching campus project.",
          ),
        ),
      );
    return () => controller.abort();
  }, [data, mode, signature, from, to, request, excluded]);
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
