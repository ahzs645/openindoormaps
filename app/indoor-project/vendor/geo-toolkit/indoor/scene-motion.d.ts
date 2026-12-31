import { Vector3, type OrthographicCamera } from 'three';
export declare function sceneMotion(camera: OrthographicCamera, target: Vector3): {
    view: OrthographicCamera;
    begin: (duration: number, now: number) => void;
    advance: (now: number, reducedMotion: boolean) => boolean;
    interrupt: () => void;
};
export declare function routeZoom(camera: OrthographicCamera, centre: Vector3, points: Vector3[], zoom: number, safe: {
    left: number;
    right: number;
    top: number;
    bottom: number;
}, minimumSpan?: number): number;
export declare const topInset = 112;
export declare function routeFrame(camera: OrthographicCamera, points: Vector3[], fitScale: number, bottomInset: number, instruction: boolean): {
    centre: Vector3;
    scale: number;
};
