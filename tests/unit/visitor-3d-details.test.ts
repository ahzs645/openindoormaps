import assert from "node:assert/strict";
import test from "node:test";
import { decodeVisitorDetails } from "../../app/indoor-project/visitor-3d-details";
import {
  progressiveSha256,
  type ProgressiveManifest,
} from "../../app/indoor-project/progressive-delivery";
const manifest = {
  revisionSha256: "release",
  provenance: { datasetSha256: "dataset", source: { modelSha256: "model" } },
} as ProgressiveManifest;
const encode = (changes = {}) =>
  new TextEncoder().encode(
    JSON.stringify({
      revisionSha256: "release",
      datasetSha256: "dataset",
      seating: [],
      doors: [],
      ...changes,
    }),
  );
test("3D details require exact bytes, source and progressive revision", async () => {
  const bytes = encode(),
    hash = progressiveSha256(bytes);
  const expected = await decodeVisitorDetails(bytes, hash, manifest);
  assert.deepEqual(expected.seating, []);
  await assert.rejects(
    decodeVisitorDetails(encode({ extra: 1 }), hash, manifest),
    /checksum/,
  );
  for (const changes of [
    { revisionSha256: "changed" },
    { datasetSha256: "other" },
    { walkingSupport: { sourceModelSha256: "wrong" } },
  ]) {
    const stale = encode(changes);
    await assert.rejects(
      decodeVisitorDetails(stale, progressiveSha256(stale), manifest),
      /different project/,
    );
  }
});
