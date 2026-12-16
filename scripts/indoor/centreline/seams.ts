import { data, verified, write, out } from "../hallway-extension/source";
import {
  nativeCirculationCells,
  nativeCirculationExactCellParts,
} from "../../../app/indoor-project/native-circulation";
import { nativeExactPartsForProposals } from "../../../app/indoor-project/native-exact-planar-topology";
import { createNativeDoorApproachQuery } from "../../../app/indoor-project/native-door-approach";
import {
  nativeRationalOverlay,
  rational,
} from "../../../app/indoor-project/native-rational-overlay";
import { projectStatedTwoFootWalkingVolume } from "../../../app/indoor-project/native-stepped-stair-v2-walking-volume";
import { createNativeExactRoutingAuthority } from "../../../app/indoor-project/native-exact-routing-authority";
import { readFileSync } from "node:fs";
import { join } from "node:path";
type P = [number, number, number];
verified(() => {
  const doors = createNativeDoorApproachQuery(data),
    authority = createNativeExactRoutingAuthority(data);
  const rows = JSON.parse(
    readFileSync(join(out, "inspection.json"), "utf8"),
  ) as [
    [number, number, number, string, string, string | null, P[]],
    string[][],
  ][];
  const seen = new Set<string>();
  const reports = [];
  for (const [[, , , c, node, , pts], checks] of rows) {
    if (checks[0][0] === "pass" || seen.has(node)) continue;
    seen.add(node);
    const [a, b] = pts;
    const ce = nativeCirculationCells(data).find((r) => r.id === c)!;
    const face = nativeCirculationExactCellParts(data, ce)!;
    const e = data.edges.find(
      (e) =>
        e.kind === "walk" &&
        e.nativeCellId === c &&
        (e.from === node || e.to === node),
    )!;
    const half = doors(e, new Set([node]))
      .filter((q) => q.z === a[2])
      .flatMap((t) => t.exactParts ?? []);
    const body = [
      [
        projectStatedTwoFootWalkingVolume(
          a,
          b,
          rational(a[2]),
          rational(a[2]),
          6,
        ).unclippedStatedStripFeet,
      ],
    ];
    const gap = nativeRationalOverlay("difference", body, face, half);
    const support = authority(a[2], gap);
    const d = nativeRationalOverlay("difference", gap, support);
    const n = nativeExactPartsForProposals(gap);
    console.log(
      node,
      JSON.stringify([a, b]),
      gap.length,
      d.length,
      JSON.stringify(n).slice(0, 250),
    );
    reports.push({
      node,
      a,
      b,
      gap: n,
      missing: nativeExactPartsForProposals(d),
    });
  }
  write("seam-report", reports);
});
