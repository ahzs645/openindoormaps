import type { IndoorProfile } from './accessibility.js';
import type { IndoorDirectory, IndoorPlace } from './directory.js';
import type { IndoorDrawing } from './geometry.js';
import { type IndoorProjection, type IndoorRouteShape } from './floors.js';
import type { IndoorGuide, IndoorRoomLabels, IndoorSceneStatus, createIndoorScene } from './rendering.js';
import { selectIndoorJourney } from './journey.js';
export interface IndoorDirections {
    path: IndoorRouteShape;
    warnings: string[];
    instructions: {
        levelId: number;
        message: string;
        pointsFeet: number[][];
    }[];
    metres: number;
}
type ShownStep = Pick<IndoorDirections['instructions'][number], 'levelId' | 'pointsFeet'>;
export interface IndoorVisitorOptions<F extends string> {
    directory: IndoorDirectory<IndoorPlace<F>>;
    initial: F;
    floors: readonly F[];
    projection: IndoorProjection<F>;
    label: (place: IndoorPlace<F>) => string;
    buildingFloor?: (building: string, current: F) => F;
    createView: (host: HTMLElement, initial: F, notify: (status: IndoorSceneStatus) => void, select: (number: string) => void, onBuilding: (id: string) => void, layout: 'docked', onOutline?: (drawing: IndoorDrawing) => void, roomLabels?: IndoorRoomLabels<F>) => ReturnType<typeof createIndoorScene<F>>;
    directions: (from: string, to: string, mode: IndoorProfile, signal: AbortSignal) => Promise<IndoorDirections>;
    /** Trusted stylesheet provided by the embedding application. */
    style?: string;
}
export declare function createIndoorVisitor<F extends string>(options: IndoorVisitorOptions<F>): {
    version: 2;
    directory: IndoorDirectory<IndoorPlace<F>>;
    floors: readonly F[];
    selectIndoorJourney: typeof selectIndoorJourney;
    mount(host: HTMLElement, notify: (status: IndoorSceneStatus) => void, select: (place: IndoorPlace<F>) => void, onFloor: (floor: F) => void, onOutline?: (drawing: IndoorDrawing) => void, roomLabels?: IndoorRoomLabels<F>): {
        setFloor: (next: F) => void;
        setPlan: (value: boolean) => void;
        setBearing: (value?: number) => void;
        setSteps: (value: boolean) => void;
        zoom: (factor: number) => void;
        tilt: (delta: number) => void;
        fit: () => void;
        retry: () => void;
        focusBuilding(id: string): void;
        focus(key: string): void;
        /** Shows a walk that was worked out elsewhere, such as one under rules the visitor does not know. */
        drawRoute(path: IndoorRouteShape, steps: readonly ShownStep[]): {
            show: (index?: number, guide?: IndoorGuide<F>) => void;
        };
        clearRoute(): void;
        directions(from: string, to: string, profile: IndoorProfile, signal: AbortSignal): Promise<{
            line: [number, number][];
            metres: number;
            warnings: string[];
            steps: {
                floor: F;
                message: string;
                metres: number;
            }[];
            show: (index?: number, guide?: IndoorGuide<F>) => void;
        }>;
        dispose(): void;
    };
};
export {};
