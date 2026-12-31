import { type IndoorDrawing } from '../geometry.js';
import type { IndoorPoint } from '../floors.js';
import { type IndoorPlace } from '../directory.js';
export declare function openIndoorMapsDirectory<F extends string>(places: readonly IndoorPlace<F>[], labels: readonly string[], targets: readonly {
    floor: string;
    number: string;
    key: string;
}[], rank?: (query: string, limit: number) => readonly string[]): import("../directory.js").IndoorDirectory<IndoorPlace<F>>;
export declare function projectOpenIndoorPoint(p: number[], transform: number[][], datumFeet: number, clearanceMetres?: number): IndoorPoint;
export declare function decodeOpenIndoorDrawing(bytes: Uint8Array): IndoorDrawing & {
    bounds: Float32Array;
};
