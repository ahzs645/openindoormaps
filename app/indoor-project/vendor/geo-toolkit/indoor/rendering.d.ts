import { type IndoorProjection, type IndoorRouteShape } from './floors.js';
import type { IndoorDrawing } from './geometry.js';
export type IndoorSceneStatus = 'outline' | 'loading' | 'ready' | 'failed' | 'unavailable';
type Marker = {
    x: number;
    y: number;
    z: number;
};
/** What a room's label says, and how it is written. */
export interface IndoorRoomName {
    /** One line, or more split at a line break. */
    text: string;
    /** CSS pixels, 11 unless given. */
    size?: number;
    weight?: number;
}
export interface IndoorBox {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
}
/** A room label on screen: its middle and its size, in CSS pixels. */
export type IndoorLabelCandidate<T extends IndoorRoomName = IndoorRoomName> = T & {
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
    /** It was on the last frame. */
    shown: boolean;
    /** Metres from the walk on this floor, while there is one. */
    fromRoute?: number;
};
/** A host's own names for rooms, and its choice of which to show. */
export interface IndoorRoomLabels<F extends string, T extends IndoorRoomName = IndoorRoomName> {
    /** Undefined leaves a room without a label, and not selectable on the map. */
    name(floor: F, id: string): T | undefined;
    /**
     * Positions in `labels` to draw, given the pixels a metre takes and the boxes already in use.
     * It runs on every frame. The chosen room is drawn regardless.
     */
    choose(labels: readonly IndoorLabelCandidate<T>[], scale: number, taken: readonly IndoorBox[]): readonly number[];
}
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
    /** Room numbers to prioritize when placing the two ends of a trip. */
    roomNumber?: (floor: F, key: string) => string | undefined;
    labelColor?: (floor: F, label: string) => string | undefined;
    /** Without these, every room number that fits is drawn once the map is close enough. */
    roomLabels?: IndoorRoomLabels<F>;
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
/** How a step is followed: from above or at an angle, turned so the way ahead is up the screen. */
export interface IndoorGuide<F extends string = string> {
    plan: boolean;
    /** Screen covered by the host's cards, in CSS pixels. */
    top?: number;
    bottom?: number;
    /** The floor to show, when it is not the step's own: where a lift arrives, for one. */
    floor?: F;
    /** Milliseconds the camera takes; 0 for a reader who prefers less motion. */
    ms?: number;
    /** The direction to put at the top instead of the way the step goes, as in `setBearing`. */
    bearing?: number;
}
export declare function createIndoorScene<F extends string>(host: HTMLElement, options: IndoorSceneOptions<F>): {
    setSheetHeight(height: number): void;
    setPlan(value: boolean): void;
    /**
     * Puts a direction at the top of the view, in degrees clockwise from the top of the drawing, such as the way
     * somebody at a fixed screen faces. Left out, the drawing's own. Called again, it undoes a visitor's turning.
     */
    setBearing(value?: number): void;
    focusPlace(number: string, coordinates: number[]): void;
    focusBuilding(id: string): void;
    focusStep(value?: Step, how?: IndoorGuide<F>): void;
    fit(): void;
    setFloor: (id: F) => void;
    zoom(factor: number): void;
    tilt(delta: number): void;
    setSteps(value: boolean): void;
    /** Reads a trip's floors ahead and leaves the camera to `focusStep`. */
    follow(how?: IndoorGuide<F>): void;
    setRoute(value: IndoorRouteShape | undefined): void;
    retry(): void;
    dispose(): void;
};
export { createIndoorVisitor, type IndoorVisitorOptions, type IndoorDirections } from './controls.js';
