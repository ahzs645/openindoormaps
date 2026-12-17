export type IndoorPoint = [number, number, number];
export interface IndoorRouteShape {
    nodes: readonly {
        levelId: number;
        pointFeet: IndoorPoint;
    }[];
    edges: readonly {
        pointsFeet: IndoorPoint[];
    }[];
}
export interface IndoorProjection<F extends string> {
    floorOf: (level: number) => F;
    project: (point: number[], floor: F) => IndoorPoint;
}
/** Do not draw a line through a floor between a departure and a later return. */
export declare function floorJourney<F extends string>(path: IndoorRouteShape, floor: F, { floorOf, project }: IndoorProjection<F>): {
    segments: IndoorPoint[][];
    stops: {
        label: string;
        point: IndoorPoint;
    }[];
};
export declare function indoorOverview<F extends string>(path: IndoorRouteShape, { floorOf, project }: IndoorProjection<F>): [number, number][];
