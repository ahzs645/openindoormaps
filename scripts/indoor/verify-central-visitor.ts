/**
 * Check the exact, independent visitor used by a local UNBC central bundle.
 * Run against a complete progressive export from that visitor. Always use the
 * normal importer first. Nothing here changes a browser's trust configuration,
 * the source tree, visitor, progressive files or any authoring project.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import { editorVisitorDataset } from "../../app/indoor-project/map-edits";
import { readIndoorProject } from "../../app/indoor-project/package";
import { matchesCampusSource } from "../../app/indoor-project/campus-link";
import { routeWorkerDataset } from "../../app/indoor-project/route-worker-dataset";
import { initializeNativeExactGeosOverlay } from "../../app/indoor-project/native-exact-geos-overlay";
import { preparedDisplayDatasetSha256 as fingerprint } from "../../app/indoor-project/prepared-display-assets";
import { PREPARED_DISPLAY_ENGINE_SHA256 as validator } from "../../app/indoor-project/prepared-display-engine-binding";
import {
  validateProgressiveManifest,
  type ProgressiveAsset,
  type ProgressiveManifest,
} from "../../app/indoor-project/progressive-delivery";
import { decodeStoredProgressiveFloor } from "../../app/indoor-project/progressive-stored-floor";
import { decodePublishedProgressiveFloor } from "../../app/indoor-project/published-floor-decoder";
import {
  tryReadPublishedProject,
  type PublishedProjectReceipt,
} from "../../app/indoor-project/published-project";
import { assertFullNormalImport } from "./admit-published-project";
import { preparedDisplayEngineBinding } from "./prepared-display-engine-binding";
import { verifyProgressiveDeliveryDirectory } from "./export-progressive-viewer";
import { publishedDefaultScopeCoverage } from "./published-default-scope-coverage";

const sha = (a: Uint8Array | string) =>
  createHash("sha256").update(a).digest("hex");
const root = fileURLToPath(new URL("../../", import.meta.url));
const [input, dir, expectedPackage, expectedManifest, reportFile] =
  process.argv.slice(2);
assert(
  input &&
    dir &&
    reportFile &&
    /^[a-f0-9]{64}$/.test(expectedPackage) &&
    /^[a-f0-9]{64}$/.test(expectedManifest),
  "Usage: verify-central-visitor.ts VISITOR.zip PROGRESSIVE_DIR ZIP_SHA256 MANIFEST_SHA256 NEW_REPORT.json",
);
assert(reportFile.endsWith(".json"));
const directory = path.resolve(dir);
const gc = () => globalThis.gc?.();
const manifestPath = path.join(directory, "manifest.json");
const manifestBytes = await readFile(manifestPath);
assert.equal(sha(manifestBytes), expectedManifest);
const manifest = JSON.parse(manifestBytes.toString()) as ProgressiveManifest;
validateProgressiveManifest(manifest);
assert.equal(manifest.provenance.packageSha256, expectedPackage);
assert.equal(manifest.provenance.enginePreparationSha256, validator);
assert.equal(preparedDisplayEngineBinding(root).sha256, validator);
assert(matchesCampusSource(manifest.provenance.source));
const bytes = new Uint8Array(await readFile(input));
assert.equal(sha(bytes), expectedPackage);
const entries: PublishedProjectReceipt["entries"] = {};
for (const [k, v] of Object.entries(unzipSync(bytes)))
  entries[k] = { bytes: v.length, sha256: sha(v) };
gc();
const progress: { stage: string; elapsedMs: number }[] = [];
await initializeNativeExactGeosOverlay();
async function verifyNormal() {
  const start = performance.now();
  const project = await readIndoorProject(bytes, (e) => {
    progress.push(e);
    console.log(JSON.stringify(e));
  });
  const elapsedMs = Math.round(performance.now() - start);
  assertFullNormalImport(progress.map((e) => e.stage));
  const meta = project.manifest;
  assert(
    meta.format === "openindoormaps-viewer" &&
      meta.version === 1 &&
      !meta.preparedDisplay,
  );
  assert.equal(meta.indoor.sha256, entries["viewer/indoor.json"].sha256);
  const data = editorVisitorDataset(project);
  assert.deepEqual(data.source, manifest.provenance.source);
  const dataset = fingerprint(data),
    routing = fingerprint(routeWorkerDataset(data));
  assert.equal(dataset, manifest.provenance.datasetSha256);
  assert.equal(routing, manifest.assets[manifest.routeAssetId].logicalSha256);
  const scopes = publishedDefaultScopeCoverage(data, manifest);
  assert(
    scopes.length > 0 && scopes.every((row) => row.scopeId),
    "An interactive floor lacks a stored scope",
  );
  return {
    elapsedMs,
    dataset,
    routing,
    metadata: fingerprint(project.rooms),
    source: data.source,
    records: data.records.length,
    nodes: data.nodes.length,
    edges: data.edges.length,
    scopes,
  };
}
const normal = await verifyNormal();
gc();
const delivery = await verifyProgressiveDeliveryDirectory(directory, manifest);
const candidate: PublishedProjectReceipt = {
  id: "unbc-local-visitor-" + expectedPackage,
  packageSha256: expectedPackage,
  packageBytes: bytes.length,
  validatorSha256: validator,
  datasetSha256: entries["viewer/indoor.json"].sha256,
  source: normal.source,
  entries,
  progressiveRevisionSha256: manifest.revisionSha256,
  validationReportSha256: "0".repeat(64),
  validationElapsedMs: normal.elapsedMs,
};
const read = async (
  _asset: ProgressiveAsset,
  rep: ProgressiveAsset["representations"][number],
) => {
  const p = path.resolve(directory, rep.path);
  assert(p.startsWith(directory + path.sep));
  return new Uint8Array(await readFile(p));
};
const floors = [];
for (const scope of manifest.scopes) {
  const desc = scope.display.descriptor;
  assert.equal(desc.binding.datasetSha256, normal.dataset);
  assert.equal(desc.binding.enginePreparationSha256, validator);
  const ordinary = fingerprint(
    await decodeStoredProgressiveFloor(manifest, scope, read),
  );
  assert.equal(ordinary, desc.logicalJsonSha256);
  gc();
  const value = await decodePublishedProgressiveFloor(manifest, scope, read, [
    candidate,
  ]);
  assert(value);
  assert.equal(fingerprint(value), ordinary);
  floors.push({
    name: scope.label,
    scope: scope.id,
    levels: scope.levelIds,
    ordinaryAndBoundHash: ordinary,
  });
  console.log("Verified", scope.label);
}
gc();
// Compare browser hydration against the real, full visitor import, including
// room metadata, every native floor, and the complete original routing data.
const restored = await tryReadPublishedProject(
  bytes,
  undefined,
  { receipts: [candidate], validatorSha256: validator },
  { retainArchiveFiles: false },
);
assert(restored?.receipt);
assert.equal(fingerprint(restored.project.rooms), normal.metadata);
assert.equal(
  fingerprint(editorVisitorDataset(restored.project)),
  normal.dataset,
);
assert.equal(
  fingerprint(routeWorkerDataset(editorVisitorDataset(restored.project))),
  normal.routing,
);
assert.equal(sha(await readFile(input)), expectedPackage);
assert.equal(sha(await readFile(manifestPath)), expectedManifest);
assert.equal(preparedDisplayEngineBinding(root).sha256, validator);
const report = {
  format: "unbc-local-full-visitor-check-v1",
  packageSha256: expectedPackage,
  manifestSha256: expectedManifest,
  validator,
  entries,
  progress,
  normal,
  delivery,
  floors,
  hydrationMatchesNormalImport: true,
};
const proof = JSON.stringify(report, null, 2) + "\n";
const receipt = { ...candidate, validationReportSha256: sha(proof) };
await writeFile(reportFile, proof, { flag: "wx" });
await writeFile(
  reportFile.slice(0, -5) + ".receipt.json",
  JSON.stringify(receipt, null, 2) + "\n",
  { flag: "wx" },
);
console.log(
  "Full visitor verified",
  receipt.packageSha256,
  receipt.validationReportSha256,
);
