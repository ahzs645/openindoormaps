export type Pixel = [number, number];
type Stop = {
    label: string;
    point: Pixel;
    radius: number;
    caption?: Pixel;
};
export type ProjectedRoute = {
    segments: Pixel[][];
    stops: Stop[];
    step: Pixel[];
};
export declare function placeStops(route: ProjectedRoute, lifts: Pixel[], visible: {
    left: number;
    top: number;
    right: number;
    bottom: number;
}): void;
export declare function overlapsRoute(route: ProjectedRoute, x: number, y: number, halfWidth: number): boolean;
export {};
