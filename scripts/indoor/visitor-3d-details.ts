/** Run only for a private deployment. The ordinary public build has no 3D data. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import type { IndoorDataset } from "../../app/indoor-project/contract";
import { hiddenLectureStairIds } from "../../app/indoor-project/lecture-stair-display";
import { nativeLectureFloorOwners } from "../../app/indoor-project/native-lecture-ownership";
import { validateProgressiveManifest } from "../../app/indoor-project/progressive-delivery";
import type { VisitorDetails } from "../../app/indoor-project/visitor-3d-details";
const [dataset, manifestFile, output] = process.argv.slice(2);
assert(
  dataset && manifestFile && output,
  "Expected indoor.json, progressive manifest.json and private output directory",
);
const manifest = JSON.parse(await readFile(manifestFile, "utf8"));
validateProgressiveManifest(manifest);
const digest = (b: Buffer | string) =>
  createHash("sha256").update(b).digest("hex");
const raw = await readFile(dataset);
assert.equal(digest(raw), manifest.provenance.datasetSha256);
const data: IndoorDataset = JSON.parse(raw.toString());
assert.equal(data.source.modelSha256, manifest.provenance.source.modelSha256);
const seats = hiddenLectureStairIds(data);
const owners = new Set(nativeLectureFloorOwners(data).map((o) => o.room.key));
const display: VisitorDetails = {
  datasetSha256: manifest.provenance.datasetSha256,
  revisionSha256: manifest.revisionSha256,
  walkingSupport: data.walkingSupport,
  // Only measured internal seating treads. Do not distribute a second graph.
  seating:
    data.stairDisplay?.sourceFlights?.filter((s) =>
      seats.has(s.stairElementId),
    ) ?? [],
  doors:
    data.doors?.filter(
      (d) => d.state === "connected" && d.roomKeys.some((k) => owners.has(k)),
    ) ?? [],
};
const body = JSON.stringify(display);
const sha = digest(body);
await mkdir(output, { recursive: true });
await writeFile(path.join(output, sha + ".json"), body);
console.log(sha);
