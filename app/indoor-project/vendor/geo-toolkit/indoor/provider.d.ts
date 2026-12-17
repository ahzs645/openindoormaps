import { type IndoorNetwork } from './routing.js';
import type { IndoorPolicy } from './accessibility.js';
import type { IndoorDrawing } from './geometry.js';
export interface IndoorRevision {
    id: string;
    revision: string;
}
export interface IndoorBuilding<F extends string> {
    id: string;
    floors: readonly F[];
    initial: F;
}
/** JSON metadata. Hashes identify the encoded assets before decompression.
 * Drawing positions are local metres in a right-handed Y-up frame. */
export interface IndoorManifest<F extends string> extends IndoorRevision {
    schemaVersion: 1;
    axes: 'Y-up';
    units: 'metres';
    outline: string;
    floors: readonly {
        id: F;
        sha256: string;
    }[];
    buildings: readonly IndoorBuilding<F>[];
}
export interface IndoorDrawingSource<F extends string> {
    /** Verify the supplied SHA-256 before decoding. */
    read(floor: F | null, sha256: string, signal: AbortSignal): Promise<IndoorDrawing>;
}
export declare function createIndoorDrawingProvider<F extends string>(expected: IndoorRevision, manifest: IndoorManifest<F>, source: IndoorDrawingSource<F>): {
    buildingFloor(id: string, current: F): F;
    loadDrawing(floor: F | null, signal: AbortSignal): Promise<IndoorDrawing>;
};
/** The source translates its own access-controlled projection into the common graph.
 * Workers need only the venue identity, not the drawing or directory payload. */
export interface IndoorNetworkSource extends IndoorRevision {
    read(): IndoorNetwork;
}
export declare function createIndoorNetworkRouter(expected: IndoorRevision, source: IndoorNetworkSource, policy: IndoorPolicy): (from: string, to: string, preferences: import("./accessibility.js").IndoorPreferences) => import("./routing.js").IndoorWalk | null;
/** A single response per worker. Cancellation never reuses stale work. */
export declare function runIndoorWorker<I, O>(create: () => Worker, input: I, signal: AbortSignal): Promise<O>;
