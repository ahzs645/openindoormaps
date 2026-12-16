import type { IndoorDataset } from "./contract";
import {
  progressiveSha256Async,
  type ProgressiveManifest,
} from "./progressive-delivery";

export interface VisitorDetails {
  datasetSha256: string;
  revisionSha256: string;
  walkingSupport: IndoorDataset["walkingSupport"];
  seating: NonNullable<
    NonNullable<IndoorDataset["stairDisplay"]>["sourceFlights"]
  >;
  doors: NonNullable<IndoorDataset["doors"]>;
}

// Optional paint data pinned by the private site's build and exact manifest.
// No URL parameter can supply a different identity, path or data source.
export async function decodeVisitorDetails(
  bytes: Uint8Array,
  hash: string,
  manifest: ProgressiveManifest,
): Promise<VisitorDetails> {
  if ((await progressiveSha256Async(bytes)) !== hash)
    throw new Error("Visitor 3D file checksum mismatch");
  const d: VisitorDetails = JSON.parse(new TextDecoder().decode(bytes));
  if (
    d.datasetSha256 !== manifest.provenance.datasetSha256 ||
    d.revisionSha256 !== manifest.revisionSha256 ||
    (d.walkingSupport &&
      d.walkingSupport.sourceModelSha256 !==
        manifest.provenance.source.modelSha256) ||
    !Array.isArray(d.seating) ||
    !Array.isArray(d.doors)
  )
    throw new Error("Visitor 3D file is for a different project");
  return d;
}
