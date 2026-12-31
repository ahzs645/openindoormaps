/** A Y-up drawing in local units, independent of geographic coordinates and tiles. */
import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
export interface LocalMeshData {
    positions: Float32Array;
    /** Three display RGB bytes per vertex, with no lighting or transfer function applied. */
    colors: Uint8Array;
    indices: Uint16Array | Uint32Array;
}
export declare function createLocalMesh({ positions, colors, indices }: LocalMeshData): {
    object: THREE.Mesh<THREE.BufferGeometry<THREE.NormalBufferAttributes, THREE.BufferGeometryEventMap>, THREE.ShaderMaterial[], THREE.Object3DEventMap>;
    dispose(): void;
};
/** A registered grid with immutable source measurements and one drawable mesh.
 * Target heights are absolute local Y coordinates, in vertex order. */
export declare function createLocalSurface(data: LocalMeshData, heights?: Float32Array): {
    seek: (progress: number, colors?: Uint8Array, tint?: number) => void;
    object: THREE.Mesh<THREE.BufferGeometry<THREE.NormalBufferAttributes, THREE.BufferGeometryEventMap>, THREE.ShaderMaterial[], THREE.Object3DEventMap>;
    dispose(): void;
};
export interface LocalFrame {
    /** Dimensions of the usable area, in CSS pixels. */
    width: number;
    height: number;
    /** Direction from the target to the camera, including distance in local units. */
    offset: THREE.Vector3;
}
/** Fit actual projected vertices. An oblique building can occupy much less than its axis-aligned box. */
export declare function localFitZoom(geometry: THREE.BufferGeometry, camera: THREE.OrthographicCamera, frame: Pick<LocalFrame, 'width' | 'height'>): number;
export interface LocalSceneOptions {
    label: string;
    /** Stable input area when the drawing canvas is transformed during gestures. */
    input?: HTMLElement;
    onChange: () => void;
    near?: number;
    far?: number;
    minTilt?: number;
    maxTilt?: number;
}
/** Where the camera looks, and from which side. */
export interface LocalPose {
    target: THREE.Vector3;
    zoom: number;
    /** Radians from straight above. */
    tilt: number;
    /** The camera's side of the target about Y, in radians from +Z. Kept when left out. */
    azimuth?: number;
}
/** A camera stop centred at a CSS pixel in the same canvas. */
export interface LocalView extends Required<LocalPose> {
    cx: number;
    cy: number;
}
/** Seek in either direction without restarting an animation or moving either endpoint. */
export declare function interpolateLocalView(from: LocalView, to: LocalView, progress: number): LocalView;
/** The azimuth that puts a direction across the ground at the top of the screen. */
export declare const facing: (x: number, z: number) => number;
/** The host schedules renders and owns the meshes. One canvas serves both plan and oblique views. */
export declare function createLocalScene({ label, input, onChange, near, far, minTilt, maxTilt, }: LocalSceneOptions): {
    canvas: HTMLCanvasElement;
    scene: THREE.Scene<THREE.Object3DEventMap>;
    camera: THREE.OrthographicCamera;
    controls: MapControls;
    focus: (target: THREE.Vector3, zoom: number) => void;
    move: (to: LocalPose, ms: number) => void;
    /** Seek along a path of local views. Integer positions land on the supplied stops. */
    seek(views: readonly LocalView[], progress: number): void;
    resize(w: number, h: number, pixelRatio?: number): void;
    /** Set the pose and return the fit scale so the host can apply its own zoom limits. */
    frame(geometry: THREE.BufferGeometry, { offset, width, height }: LocalFrame): number;
    setPlan(plan: boolean, obliqueTilt?: number): void;
    tiltBy(delta: number): void;
    project(point: readonly [number, number, number]): [number, number];
    pick(object: THREE.Object3D, x: number, y: number, view?: THREE.OrthographicCamera): THREE.Vector3 | undefined;
    render(view?: THREE.OrthographicCamera): void;
    /** Two passes with identical framing. Scissoring only affects the pixels drawn. */
    renderComparison(percent: number, prepare: (side: "left" | "right") => void): void;
    /** Upload a new mesh before the first visible frame. */
    warm(): void;
    dispose(): void;
};
