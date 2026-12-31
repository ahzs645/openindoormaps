import * as THREE from 'three';
import { type IndoorDrawing } from './geometry.js';
export declare function createMesh(data: IndoorDrawing): {
    labels: import("./geometry.js").IndoorLabel[];
    prepare: (camera: THREE.Camera, steps: boolean) => void;
    object: THREE.Mesh<THREE.BufferGeometry<THREE.NormalBufferAttributes, THREE.BufferGeometryEventMap>, THREE.ShaderMaterial[], THREE.Object3DEventMap>;
    dispose(): void;
};
