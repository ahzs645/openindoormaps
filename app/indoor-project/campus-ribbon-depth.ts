import type { MeshBasicMaterial, Vector2 } from "three";

// The named floor cap in precision-surface-layer has factor and units -8.
// A steep projected path can have nearly zero depth slope while the floor
// under it has substantial slope. Reusing factor -8 on that path leaves the
// cap in front of the line at the foot of a flight. Evaluate the *horizontal*
// plane at each vertex instead. The projected tangent vectors to that plane
// give its exact change in depth per pixel, even when the camera is rotated.
// Only the depth component changes. Walls still occlude the path.
const capFactor = 8;
const project = `#include <project_vertex>
  if (gl_Position.w > 0.0) {
    vec3 ndc = gl_Position.xyz / gl_Position.w;
    vec3 east = projectionMatrix[0].xyz - projectionMatrix[0].w * ndc;
    vec3 north = projectionMatrix[1].xyz - projectionMatrix[1].w * ndc;
    vec3 normalToFloor = cross(east, north);
    vec2 slope = abs(normalToFloor.xy) / max(abs(normalToFloor.z), 1e-15);
    vec2 dz = slope * floorPixelScale;
    gl_Position.z -= gl_Position.w * min(0.005, max(dz.x, dz.y));
  }`;

export function matchFloorDepth(material: MeshBasicMaterial, scale: Vector2) {
  material.polygonOffset = true;
  material.polygonOffsetFactor = 0;
  material.polygonOffsetUnits = -capFactor;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.floorPixelScale = { value: scale };
    shader.vertexShader =
      "uniform vec2 floorPixelScale;\n" +
      shader.vertexShader.replace("#include <project_vertex>", project);
  };
  material.customProgramCacheKey = () => "campus-horizontal-depth-v1";
}

export function resizeFloorBias(scale: Vector2, width: number, height: number) {
  // Normalized device coordinates span two units across the drawing buffer.
  scale.set(
    (2 * capFactor) / Math.max(width, 1),
    (2 * capFactor) / Math.max(height, 1),
  );
}
