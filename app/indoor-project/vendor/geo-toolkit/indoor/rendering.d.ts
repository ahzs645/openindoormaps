import { type IndoorProjection, type IndoorRouteShape } from './floors.js';
import type { IndoorDrawing } from './geometry.js';
export type IndoorSceneStatus = 'outline' | 'loading' | 'ready' | 'failed' | 'unavailable';
type Marker = {
    x: number;
    y: number;
    z: number;
};
export interface IndoorSceneOptions<F extends string> {
    initial: F;
    /** Null requests the shell. Positions of annotations and labels use millimetres. */
    loadDrawing: (floor: F | null, signal: AbortSignal) => Promise<IndoorDrawing>;
    floors: Record<F, {
        lifts?: readonly (Marker & {
            name: string;
            uncertain?: boolean;
        })[];
        notes?: readonly (Marker & {
            text: string;
            type?: string;
        })[];
    }>;
    projection: IndoorProjection<F>;
    onStatus: (status: IndoorSceneStatus) => void;
    onSelect: (label: string) => void;
    onBuilding: (id: string) => void;
    onOutline?: (drawing: IndoorDrawing) => void;
    labelColor?: (floor: F, label: string) => string | undefined;
    layout?: 'overlay' | 'docked';
    labels?: {
        plan: string;
        scene: string;
    };
    bearing?: {
        landscape: number;
        portrait: number;
    };
}
type Step = {
    pointsFeet: number[][];
};
export declare function createIndoorScene<F extends string>(host: HTMLElement, options: IndoorSceneOptions<F>): {
    setSheetHeight(height: number): void;
    setPlan(value: boolean): void;
    focusPlace(number: string, coordinates: number[]): void;
    focusBuilding(id: string): void;
    focusStep(value?: Step): void;
    fit(): void;
    setFloor: (id: F) => void;
    zoom(factor: number): void;
    tilt: (delta: number) => void;
    setSteps(value: boolean): void;
    setRoute(value: IndoorRouteShape | undefined): void;
    retry(): void;
    dispose(): void;
};
export { createIndoorVisitor, type IndoorVisitorOptions, type IndoorDirections } from './controls.js';
