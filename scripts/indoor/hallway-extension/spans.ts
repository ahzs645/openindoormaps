import proposalsWithBends from "./bends.json";
import type { IndoorDataset } from "../../../app/indoor-project/contract";
import type { ProjectRoutingGraph } from "../../../app/indoor-project/routing-graph";
import { reviewedCorridorStripSupported } from "../../../app/indoor-project/native-public-corridor-strip";
import { corridorRunAvoidsOtherBranches } from "../../../app/indoor-project/native-public-corridor-strip";
import type { PreparedRouting } from "../../../app/indoor-project/prepared-routing";
import type { SharedGuidePoint as Point } from "../../../app/indoor-project/shared-corridor-guides";
import { nativeCirculationCells } from "../../../app/indoor-project/native-circulation";
type Station = {
  v: string;
  n: string;
  cell: string;
  p: Point;
  owner: string;
  level: number;
};
/** Inter-component proposals only between verified original stations with
 * a common, walkable circulation owner. A shared label or proximity never
 * substitutes for a continuous, independently replayed two-foot strip. */
export function checkedSpans(
  data: IndoorDataset,
  graph: ProjectRoutingGraph,
  positions: Map<string, Point>,
  arcs: { f: string; t: string; e: string }[],
  walks: { points?: Point[]; from: string; to: string }[],
) {
  const parent = new Map<string, string>();
  function root(v: string): string {
    let a = v;
    while (parent.has(a)) a = parent.get(a)!;
    if (v !== a) parent.set(v, a);
    return a;
  }
  function join(a: string, b: string) {
    const u = root(a),
      v = root(b);
    if (u !== v) parent.set(u, v);
  }
  const incident = new Set<string>();
  const natives = new Map(data.edges.map((e) => [e.id, e]));
  const guides = (data as IndoorDataset & { preparedRouting: PreparedRouting })
    .preparedRouting.guides;
  const ids = new Set(guides.map((g) => g.edgeId));
  for (const a of arcs) {
    join(a.f, a.t);
    const e = natives.get(a.e);
    if (!e?.enabled || !e.nativeCellId || !ids.has(e.id)) continue;
    if (
      ![e.from, e.to].every((n) =>
        graph.adjacency
          .get(n)
          ?.some(
            (l) =>
              l.edge.id === e.id &&
              !l.passages.length &&
              !l.requiredRooms.length &&
              !l.blockers.length,
          ),
      )
    )
      continue;
    for (const v of [a.f, a.t]) {
      const [terminal, stop] = JSON.parse(v);
      if (
        stop &&
        [e.from, e.to].includes(terminal) &&
        JSON.parse(stop)[0] === e.nativeCellId
      )
        incident.add(v);
    }
  }
  for (const e of walks)
    if (e.points) join(JSON.stringify([e.from]), JSON.stringify([e.to]));
  const nodes = new Map(data.nodes.map((n) => [n.id, n]));
  const cells = new Map(nativeCirculationCells(data).map((c) => [c.id, c]));
  const clusters = new Map<string, Station[]>();
  for (const v of incident) {
    const [terminal, stop] = JSON.parse(v);
    const [cell, x, y, z] = JSON.parse(stop),
      p = positions.get(v)!,
      n = nodes.get(terminal);
    if (!n || x !== p[0] || y !== p[1] || z !== p[2] || z !== n.pointFeet[2])
      continue;
    const owner = graph.records.get(n.roomKey);
    if (
      !owner?.walkable ||
      !owner.circulation ||
      owner.access === "staff" ||
      owner.stair ||
      owner.levelId !== n.levelId ||
      !cells.get(cell)?.roomKeys.includes(owner.key)
    )
      continue;
    const key = JSON.stringify([cell, n.levelId, n.roomKey]);
    const region = clusters.get(key) ?? [];
    region.push({
      v,
      n: terminal,
      p,
      cell,
      owner: n.roomKey,
      level: n.levelId,
    });
    clusters.set(key, region);
  }
  const proposals: { a: Station; b: Station; d: number }[] = [];
  for (const group of clusters.values())
    for (const [i, a] of group.entries())
      for (const b of group.slice(i + 1)) {
        if (root(a.v) === root(b.v) || a.n === b.n) continue;
        const d = Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]);
        if (d > 0.1 && d < 70) proposals.push({ a, b, d });
      }
  const results = [];
  const direct = proposals.sort((x, y) => x.d - y.d);
  const candidates: { a: Station; b: Station; d: number; via?: Point }[] = [
    ...direct,
  ];
  for (const tuple of proposalsWithBends) {
    const [p, q, v] = tuple as [string, string, Point];
    const proposal = direct.find(
      ({ a, b }) => (a.v === p && b.v === q) || (a.v === q && b.v === p),
    );
    if (
      !proposal ||
      v.length !== 3 ||
      !v.every(Number.isFinite) ||
      v[2] !== proposal.a.p[2]
    )
      continue;
    const { a, b } = proposal;
    const d =
      Math.hypot(a.p[0] - v[0], a.p[1] - v[1]) +
      Math.hypot(b.p[0] - v[0], b.p[1] - v[1]);
    if (d <= 1.6 * proposal.d) candidates.push({ a, b, d, via: v });
  }
  for (const { a, b, d, via } of candidates) {
    if (root(a.v) === root(b.v)) continue;
    const line = via ? [a.p, via, b.p] : [a.p, b.p];
    const conflict = graph.allAdjacency
      .get(a.n)
      ?.some(
        (l) =>
          l.to === b.n &&
          (l.blockers.length || l.requiredRooms.length || l.passages.length),
      );
    if (conflict) continue;
    if (!corridorRunAvoidsOtherBranches(line, guides, a.cell)) continue;
    if (!reviewedCorridorStripSupported(data, a.cell, a.level, a.p[2], line))
      continue;
    results.push({
      from: a.v,
      to: b.v,
      owner: a.owner,
      cell: a.cell,
      level: a.level,
      points: line,
      metres: d * data.alignment.horizontalMetresPerFoot,
    });
    join(a.v, b.v);
  }
  return results;
}
