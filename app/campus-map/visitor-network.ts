// Translate only a manifest-validated public projection. The generated
// desktop atlas keeps its own planner, including its private review modes.
import {
  createIndoorNetworkRouter,
  type IndoorPreferences,
} from "../indoor-project/vendor/geo-toolkit/indoor/index.js";
import manifest from "./manifest.json";
import { campusRevision } from "./revision";
import { matchesCampusSource } from "../indoor-project/campus-link";
import type { CentralData } from "./solve";
import { walkingPolicy } from "./unbc-policy";

export function createVisitorPlanner(db: CentralData) {
  if (
    !matchesCampusSource(db.source) ||
    db.graph !== manifest.graph ||
    db.v.length !== manifest.vertices ||
    db.e.length !== manifest.centralEdges ||
    !Array.isArray(db.checkedEdges) ||
    db.checkedEdges.length !== manifest.measured.length
  )
    throw new Error("Campus graph and map revisions do not match.");
  // Native directions have no elevated-access or trial option. A mismatched
  // projection must never introduce a shortcut through a controlled section.
  const segments = [...db.e, ...db.checkedEdges];
  const measuredIds = new Set(manifest.measured.map((row) => row[0]));
  const flights = new Set(
    manifest.measured.map((row) => row[3]).filter((i) => i >= 0),
  );
  if (
    db.e.some(
      (e) =>
        "checked" in e ||
        measuredIds.has(e.sourceIndex) ||
        (e.change != null && flights.has(e.change)),
    ) ||
    db.t.some((h, i) => flights.has(i) !== (h.checked === true)) ||
    db.checkedEdges.some((e, i) => {
      const [edge, a, b, change, native] = manifest.measured[i];
      if (
        e.checked !== true ||
        e.sourceIndex !== edge ||
        e.a !== a ||
        e.b !== b ||
        (e.change ?? -1) !== change
      )
        return true;
      if (change < 0) return e.k !== "walk" && e.k !== "door" && e.k !== "sill";
      const h = db.t[change];
      return (
        h?.k !== "stairs" ||
        e.k !== "stairs" ||
        h.nativeId !== String(native) ||
        !h.steps ||
        !e.z ||
        e.z.length !== (e.via?.length ?? 0) + 2
      );
    }) ||
    [...segments, ...db.t].some((e) =>
      [
        "access",
        "enabled",
        "restricted",
        "controlled",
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
  const route = createIndoorNetworkRouter(
    campusRevision,
    {
      id: campusRevision.id,
      revision: db.graph,
      read: () => ({
        reference: db.places[db.reference].d[0],
        vertices: db.v.map(([x, y]) => [x, y]),
        stops: db.places.map(({ key, d, doors }) => ({
          key,
          entries: d.flatMap((vertex) => {
            const matches = doors?.filter(([v]) => vertex === v);
            return matches?.length
              ? matches.map(([, id]) => ({
                  vertex,
                  door: id == null ? undefined : String(id),
                }))
              : [{ vertex, door: undefined }];
          }),
        })),
        links: segments.map((e) => {
          const h = e.change == null ? undefined : db.t[e.change];
          if (e.change != null && (!h?.id || h.k !== e.k))
            throw new Error("Unrecognized height change.");
          return {
            from: e.a,
            to: e.b,
            metres: e.m,
            kind: e.k,
            via: e.via,
            access: "public",
            tags: [e.door, e.gateEnd, ...(e.flags ?? [])]
              .filter((v) => v != null)
              .map(String),
            sourceIndex: e.sourceIndex,
            measuredOnly: e.checked,
            thresholdMm: e.sillMm,
            connector: h
              ? {
                  id: h.id,
                  nativeId: h.nativeId,
                  uncertain: h.uncertain,
                  gradePercent: h.maxGrade,
                  widthMetres: h.width,
                  gapMm: h.gap,
                }
              : undefined,
          };
        }),
      }),
    },
    walkingPolicy,
  );
  function journey(from: string, to: string, preferences: IndoorPreferences) {
    const path = route(from, to, preferences);
    if (!path) return null;
    const raised = new Map<number, number>(),
      flags = new Set<string>(),
      doors: number[] = [],
      measured: number[] = [];
    for (const [i, j] of path.links.entries()) {
      const edge = segments[j];
      const door = edge.door ?? edge.gateEnd;
      if (door != null && edge.sillMm && edge.sillMm > 0)
        raised.set(door, edge.sillMm);
      for (const flag of edge.flags ?? []) flags.add(flag);
      const ids = [edge.door, edge.gateEnd];
      if (path.vertices[i] !== edge.a) ids.reverse();
      for (const id of ids)
        if (id != null && doors.at(-1) !== id) doors.push(id);
      if (edge.change != null && edge.checked) measured.push(edge.change);
    }
    return {
      vs: path.vertices,
      js: path.links,
      m: path.metres,
      sills: [...raised],
      flags: [...flags],
      doors,
      measured,
      local: path.local,
      campusViaUncertainLift: path.referenceViaUncertainConnector,
    };
  }
  return { journey, segments, flights };
}
