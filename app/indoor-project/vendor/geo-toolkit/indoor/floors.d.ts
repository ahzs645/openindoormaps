export type IndoorPoint = [number, number, number];
export interface IndoorRouteShape {
    nodes: readonly {
        levelId: number;
        pointFeet: IndoorPoint;
        roomKey?: string;
    }[];
    edges: readonly {
        pointsFeet: IndoorPoint[];
        kind?: string;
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
        lift?: boolean | undefined;
        label: string;
        point: IndoorPoint;
    }[];
};
/** Metres on plan from a point to the walk shown on a floor, or undefined when none of it is there. */
export declare function distanceFromJourney({ segments, stops }: Pick<ReturnType<typeof floorJourney>, 'segments' | 'stops'>, [x, , z]: Readonly<IndoorPoint>): number | undefined;
export declare function indoorOverview<F extends string>(path: IndoorRouteShape, { floorOf, project }: IndoorProjection<F>): [number, number][];
