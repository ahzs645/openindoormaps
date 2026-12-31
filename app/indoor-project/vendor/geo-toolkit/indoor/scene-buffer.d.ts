import { OrthographicCamera } from 'three';
export declare function sceneBuffer(canvas: HTMLCanvasElement): {
    frame: (view: OrthographicCamera, moving: boolean) => OrthographicCamera | null;
    reset: () => void;
    readonly active: boolean;
};
