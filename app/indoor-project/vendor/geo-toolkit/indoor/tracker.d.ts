type Point = readonly [number, number];
type Venue = {
    vertices: readonly Point[];
    levels: readonly string[];
};
type TrackedWalk = {
    nodes: readonly number[];
    connector?: string;
};
export type IndoorFix = {
    x: number;
    z: number;
    floor: string;
    /** Horizontal uncertainty radius in metres. */
    accuracy: number;
    /** Milliseconds on the same clock as update's now argument. */
    time: number;
};
export type IndoorPositionState = {
    status: 'tracking' | 'arrived' | 'stale' | 'wrong-floor' | 'coarse' | 'off-route' | 'invalid';
    point: [number, number] | null;
    floor: string;
    step: number;
    /** Index in walk.nodes at or immediately behind the projection. */
    at: number;
    progress: number;
    remaining: number;
};
/** Use one instance per trip and position source. A reroute requires a new tracker. */
export declare function createIndoorTracker(data: Venue, walk: TrackedWalk, steps: readonly {
    at: number;
}[]): {
    durationMs: number;
    update: (fix: IndoorFix, nowMs?: number) => IndoorPositionState;
    replay: (elapsedMs: number) => IndoorFix;
    sample: (elapsedMs: number) => IndoorPositionState;
    current: (nowMs?: number) => IndoorPositionState;
};
export {};
