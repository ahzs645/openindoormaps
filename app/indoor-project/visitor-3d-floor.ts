import type { VisitorScopeView } from "./progressive-visitor-client";
import type {
  FeatureCollection,
  MultiLineString,
  MultiPolygon,
  Polygon,
} from "geojson";
import type { PreparedFloor } from "./prepared-floor";
import type {
  ProgressiveOverview,
  ProgressivePresentationContext,
  ProgressiveScope,
  ProgressiveManifest,
} from "./progressive-delivery";
import { progressiveSha256Async } from "./progressive-delivery";
import { preparedDisplayBindingSha256 } from "./prepared-display-assets";

type Shapes = FeatureCollection<MultiPolygon>;

// Presentation only. This is never registered as a prepared display or used
// as a graph, an authoring floor or a source of access decisions.
export type Visitor3dFloor = {
  floor: PreparedFloor;
  context: ProgressivePresentationContext;
  overview: ProgressiveOverview;
  drawing: {
    drops: [string, { metres: number; centre?: number[] }][];
    areas: FeatureCollection<Polygon | MultiPolygon>;
    blocks: Shapes;
    walls: Shapes;
    areaEdges: FeatureCollection<MultiLineString>;
    blockEdges: FeatureCollection<MultiLineString>;
    buildings: Shapes;
    theatres?: { solid: Shapes; steps: Shapes; solidWalls: Shapes };
  };
};

export type VisitorDrawingView = VisitorScopeView & {
  compact?: Visitor3dFloor;
};

export const floorFormat = "openindoormaps-visitor-3d-v1";
export type Visitor3dIndex = {
  format: typeof floorFormat;
  revision: string;
  dataset: string;
  details: string;
  floors: {
    id: string;
    binding: string;
    hash: string;
    bytes: number;
    expanded: number;
  }[];
};

export function floorEntry(
  index: Visitor3dIndex,
  manifest: ProgressiveManifest,
  scope: ProgressiveScope,
  details: string,
) {
  const item = index.floors.find((f) => f.id === scope.id);
  if (
    index.format !== floorFormat ||
    index.revision !== manifest.revisionSha256 ||
    index.dataset !== manifest.provenance.datasetSha256 ||
    index.details !== details ||
    !item ||
    item.binding !== scope.display.descriptor.bindingSha256 ||
    !/^[a-f0-9]{64}$/.test(item.hash) ||
    !Number.isSafeInteger(item.bytes) ||
    item.bytes < 1 ||
    item.bytes > 32 * 1024 * 1024 ||
    !Number.isSafeInteger(item.expanded) ||
    item.expanded < 1 ||
    item.expanded > 128 * 1024 * 1024
  )
    throw new Error("Mismatched visitor drawing");
  return item;
}

export function coordinateDepth(type: string) {
  switch (type) {
    case "Point": {
      return 0;
    }
    case "LineString":
    case "MultiPoint": {
      return 1;
    }
    case "Polygon":
    case "MultiLineString": {
      return 2;
    }
    case "MultiPolygon": {
      return 3;
    }
    default: {
      throw new Error("Unsupported visitor geometry");
    }
  }
}

// Exact coordinates are pooled across paint, picking, outlines and stairs.
// Sixteen byte planes retain both IEEE doubles without a grid or rounding.
export function decodeDrawing<T>(raw: Uint8Array): T {
  const header = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const n = header.getUint32(0, true);
  let offset = 8 + n * 16;
  const end = offset + header.getUint32(4, true);
  if (end >= raw.length) throw new Error("Truncated drawing");
  const pairs: number[][] = [];
  const buf = new Uint8Array(16);
  const point = new DataView(buf.buffer);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 16; j++) buf[j] = raw[8 + j * n + i];
    pairs[i] = [point.getFloat64(0, true), point.getFloat64(8, true)];
  }
  const { geometries, body } = JSON.parse(
    new TextDecoder("utf8", { fatal: true }).decode(raw.subarray(end)),
  );
  // The shape type gives the nesting depth. Each list starts with its
  // length. Leaf values are signed deltas of indices, never coordinates.
  function read() {
    let v = 0;
    for (let shift = 0; shift <= 28 && offset < end; shift += 7) {
      const b = raw[offset++];
      if (shift === 28 && b > 15) break;
      v |= (b & 127) << shift;
      if (b < 128) return v >>> 0;
    }
    throw new Error("Invalid drawing integer");
  }
  let last = 0;
  function expand(depth: number): unknown {
    if (depth === 0) {
      const code = read();
      last += (code >>> 1) ^ -(code & 1);
      if (!pairs[last]) throw new Error("Unknown drawing point");
      return pairs[last];
    }
    const length = read();
    if (length > end - offset) throw new Error("Invalid drawing length");
    const list: unknown[] = [];
    for (let i = 0; i < length; i++) list[i] = expand(depth - 1);
    return list;
  }
  for (const g of geometries) g.coordinates = expand(coordinateDepth(g.type));
  if (offset !== end) throw new Error("Unexpected drawing data");
  function restore(value: unknown) {
    if (!value || typeof value !== "object") return;
    if ("type" in value && value.type === "FeatureCollection") {
      for (const feature of (
        value as unknown as { features: { geometry: number }[] }
      ).features) {
        const geometry = geometries[feature.geometry];
        if (!geometry) throw new Error("Unknown drawing geometry");
        feature.geometry = geometry;
      }
    } else for (const child of Object.values(value)) restore(child);
  }
  restore(body);
  return body;
}

async function checkedBytes(
  url: string,
  hash: string,
  limit: number,
  signal: AbortSignal,
) {
  const response = await fetch(url, {
    signal,
    mode: "same-origin",
    redirect: "error",
  });
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get("Content-Length")) > limit
  )
    throw new Error("Missing visitor drawing");
  const bytes = await boundedStream(response.body, limit, signal);
  if ((await progressiveSha256Async(bytes)) !== hash)
    throw new Error("Corrupt visitor drawing");
  return bytes;
}

async function boundedStream(
  stream: ReadableStream<Uint8Array>,
  limit: number,
  signal: AbortSignal,
) {
  const reader = stream.getReader();
  const data = new Uint8Array(limit);
  let used = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (signal.aborted || value.length > limit - used) {
      await reader.cancel();
      throw new Error("Oversized drawing");
    }
    data.set(value, used);
    used += value.length;
  }
  return data.subarray(0, used);
}

// Both hashes are build inputs. A link cannot opt a different project into
// this path. Offline maps and unrecognized revisions use the standard client.
export async function loadVisitor3dFloor(
  manifest: ProgressiveManifest,
  scope: ProgressiveScope,
  signal: AbortSignal,
): Promise<Visitor3dFloor | undefined> {
  const pin = import.meta.env.VITE_VISITOR_FLOORS_SHA256;
  const details = import.meta.env.VITE_VISITOR_3D_SHA256;
  if (
    !pin ||
    !details ||
    !/^[a-f0-9]{64}$/.test(pin) ||
    typeof DecompressionStream === "undefined"
  )
    return;
  const base = import.meta.env.BASE_URL + "data/visitor-3d/";
  try {
    const index: Visitor3dIndex = JSON.parse(
      new TextDecoder().decode(
        await checkedBytes(base + pin + ".json", pin, 65_536, signal),
      ),
    );
    const entry = floorEntry(index, manifest, scope, details);
    const bytes = await checkedBytes(
      base + entry.hash + ".bin",
      entry.hash,
      entry.bytes,
      signal,
    );
    if (bytes.length !== entry.bytes) return;
    // Hash the stored stream before inflating it. The expected length and
    // digest are both supplied by the pinned, exporter-generated index.
    const raw = await boundedStream(
      new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")),
      entry.expanded,
      signal,
    );
    if (raw.length !== entry.expanded) return;
    signal.throwIfAborted();
    const value = decodeDrawing<Visitor3dFloor>(raw);
    if (
      preparedDisplayBindingSha256(value.context.binding) !== entry.binding ||
      preparedDisplayBindingSha256(value.overview.binding) !== entry.binding
    )
      return;
    return value;
  } catch {
    signal.throwIfAborted();
    return;
  }
}
