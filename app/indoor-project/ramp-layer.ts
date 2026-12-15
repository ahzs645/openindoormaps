import { MercatorCoordinate, type CustomLayerInterface } from "maplibre-gl";
import type { CampusOverlay } from "./campus-hallways";
import * as THREE from "three";
import { campusStairRibbon } from "./campus-stair-ribbon";
import { routeRibbonPositions } from "./route-ribbon";
import { floorHeightDatum, nativeRampHeightDatum } from "./relative-heights";
import { HALLWAY_COLOR } from "./display-passages";
import type { IndoorDataset } from "./contract";
import { geographicPoint, type ProjectRoute } from "./routing";
import {
  ROOM_DETAIL_START,
  ROOM_DETAIL_END,
  zoomFade,
} from "./zoom-presentation";

/** Draw measured ramp faces with their continuous rise and turning landing.
 * The shared depth buffer lets nearby walls occlude the ramp naturally. */
export function nativeRampLayer(
  data: IndoorDataset,
  levelIds: number[],
  building: string,
  three: boolean,
  review: boolean,
  route: ProjectRoute | null = null,
  nativeModel = false,
  relativeHeights = false,
  displayContext?: { physicalHeights: boolean; datumFeet: number },
  central?: CampusOverlay,
): CustomLayerInterface {
  const physicalHeights =
    displayContext?.physicalHeights ??
    (relativeHeights || !!data.nativeIndoorEnvelopes);
  const origin = MercatorCoordinate.fromLngLat(data.alignment.originGeographic);
  const metre = origin.meterInMercatorCoordinateUnits();
  const transform = new THREE.Matrix4()
    .makeTranslation(origin.x, origin.y, 0)
    .multiply(new THREE.Matrix4().makeScale(metre, -metre, metre));
  const scene = new THREE.Scene(),
    camera = new THREE.Camera();
  const material = new THREE.MeshLambertMaterial({
    color: "#d5eef6",
    side: THREE.DoubleSide,
    depthTest: true,
    depthWrite: true,
  });
  const platformMaterial = new THREE.MeshLambertMaterial({
    color: "#d3d6d4",
    side: THREE.DoubleSide,
    depthTest: true,
    depthWrite: true,
  });
  const unreviewedMaterial = material.clone();
  unreviewedMaterial.color.set("#d3d6d4");
  // Plan views use the same unlit tint as circulation fills. A lit, depth-
  // tested 3D mesh can turn pale ramps white or hide them beneath the floor.
  const planMaterial = new THREE.MeshBasicMaterial({
    color: HALLWAY_COLOR,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
  });
  const unreviewedPlanMaterial = planMaterial.clone();
  unreviewedPlanMaterial.color.set("#d3d6d4");
  // Match the named floor cap's raster bias in precision-surface-layer.
  // Without it the cap can cover these physically higher ribbons at a pitch.
  // Keep depth testing for walls and leave every native height unchanged.
  const floorBias = {
    polygonOffset: true,
    polygonOffsetFactor: -8,
    polygonOffsetUnits: -8,
  };
  const routeMaterial = new THREE.MeshBasicMaterial({
    ...(route && "campusChanges" in route ? floorBias : {}),
    color: route && "campusChanges" in route ? "#073BB9" : "#39b4f7",
    side: THREE.DoubleSide,
    depthTest: true,
    depthWrite: true,
  });
  scene.add(new THREE.AmbientLight("#ffffff", 2.1));
  const light = new THREE.DirectionalLight("#ffffff", 1.5);
  light.position.set(-10, -10, 20);
  scene.add(light);
  const routePaths = new Map<
    NonNullable<ProjectRoute>["paths"][number],
    number
  >();
  const sharedDatum =
    displayContext?.datumFeet ?? floorHeightDatum(data, levelIds);
  if (physicalHeights && (three || nativeModel))
    for (const path of route?.paths ?? [])
      if (path.levelIds.some((id) => levelIds.includes(id)))
        routePaths.set(path, sharedDatum);
  for (const ramp of data.rampDisplay?.ramps ?? []) {
    const edge = data.edges.find((e) => e.id === ramp.edgeId);
    const datum =
      displayContext && physicalHeights
        ? displayContext.datumFeet
        : nativeRampHeightDatum(
            data,
            levelIds,
            ramp.edgeId,
            nativeModel,
            physicalHeights,
          );
    if (
      !ramp.levelIds.some((id) => levelIds.includes(id)) ||
      (building !== "all" &&
        !(
          ramp.buildings?.includes(building) ||
          edge?.roomKeys.some((key) =>
            data.records.some((r) => r.key === key && r.building === building),
          )
        ))
    )
      continue;
    if (three && physicalHeights && !nativeModel) {
      const faces = [
        ...(ramp.bodyTrianglesFeet ?? []),
        ...(ramp.platforms?.flatMap((p) => p.trianglesFeet) ?? []),
      ];
      if (faces.length > 0) {
        const positions = faces.flatMap((t) =>
          t.flatMap((p) => {
            const point = MercatorCoordinate.fromLngLat(
              geographicPoint(data, p),
            );
            return [
              (point.x - origin.x) / metre,
              -(point.y - origin.y) / metre,
              (p[2] - datum) * data.alignment.verticalMetresPerFoot + 0.025,
            ];
          }),
        );
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute(
          "position",
          new THREE.Float32BufferAttribute(positions, 3),
        );
        geometry.computeVertexNormals();
        const platform = new THREE.Mesh(geometry, platformMaterial);
        platform.frustumCulled = false;
        scene.add(platform);
      }
    }
    const positions = (ramp.displayTrianglesFeet ?? ramp.trianglesFeet).flatMap(
      (triangle) =>
        triangle.flatMap((p) => {
          const point = MercatorCoordinate.fromLngLat(geographicPoint(data, p));
          return [
            (point.x - origin.x) / metre,
            -(point.y - origin.y) / metre,
            three
              ? (p[2] - datum) * data.alignment.verticalMetresPerFoot +
                (physicalHeights && ramp.bodyTrianglesFeet ? 0.026 : 0.025)
              : 0.025,
          ];
        }),
    );
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(positions, 3),
    );
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(
      geometry,
      three
        ? ramp.circulation || edge
          ? material
          : unreviewedMaterial
        : ramp.circulation || edge
          ? planMaterial
          : unreviewedPlanMaterial,
    );
    mesh.frustumCulled = false;
    if (nativeModel) geometry.dispose();
    else scene.add(mesh);
    if (three || nativeModel)
      for (const path of route?.paths ?? []) {
        if (
          !path.edgeIds.some((id) =>
            route!.edges.some(
              (e) => e.id === id && e.nativeElementId === ramp.nativeElementId,
            ),
          )
        )
          continue;
        routePaths.set(path, datum);
      }
  }
  const stairIds = new Set(
    route && "campusChanges" in route
      ? route.edges
          .filter(
            (edge) => edge.kind === "local-steps" || edge.kind === "stairs",
          )
          .map((edge) => edge.id)
      : [],
  );
  for (const [path, datum] of routePaths) {
    const points = path.pointsFeet.map((p): [number, number, number] => {
      const point = MercatorCoordinate.fromLngLat(geographicPoint(data, p));
      return [
        (point.x - origin.x) / metre,
        -(point.y - origin.y) / metre,
        (p[2] - datum) * data.alignment.verticalMetresPerFoot + 0.07,
      ];
    });
    const ribbon = path.edgeIds.some((id) => stairIds.has(id))
      ? campusStairRibbon(points)
      : routeRibbonPositions(points);
    const lineGeometry = new THREE.BufferGeometry();
    lineGeometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(ribbon, 3),
    );
    const line = new THREE.Mesh(lineGeometry, routeMaterial);
    line.frustumCulled = false;
    scene.add(line);
  }

  // Batch the campus guides by ink. Shared guide ends and all physical changes
  // keep the same surveyed XYs and vertical samples as the routing worker.
  const guideMaterials: THREE.MeshBasicMaterial[] = [];
  if (central && physicalHeights && (three || nativeModel)) {
    const samples = new Map(
      data.nativeLevels.map((row) => [row.id, row.elevationFeet]),
    );
    const batches = new Map<string, number[]>();
    for (const feature of central.hallwayPaths.features) {
      const props = feature.properties!;
      const z = samples.get(props.levelId);
      const color = props.warning
        ? "#b07721"
        : props.role === "approach"
          ? "#257e74"
          : "#087ffc";
      const xyz = feature.geometry.coordinates.map(
        ([lon, lat], i): [number, number, number] => {
          const p = MercatorCoordinate.fromLngLat([lon, lat]);
          const h = props.heightsFeet?.[i] ?? z;
          return [
            (p.x - origin.x) / metre,
            -(p.y - origin.y) / metre,
            (h - sharedDatum) * data.alignment.verticalMetresPerFoot + 0.045,
          ];
        },
      );
      if (!xyz.every((point) => point.every(Number.isFinite))) continue;
      const group = batches.get(color) ?? [];
      const width = props.role === "approach" ? 0.032 : 0.059;
      const stroke =
        props.kind === "local-steps"
          ? campusStairRibbon(xyz, width)
          : routeRibbonPositions(xyz, width);
      for (const value of stroke) group.push(value);
      batches.set(color, group);
    }
    for (const [color, values] of batches) {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(values, 3),
      );
      const mat = new THREE.MeshBasicMaterial({
        ...floorBias,
        color,
        side: THREE.DoubleSide,
        depthTest: true,
        depthWrite: true,
      });
      const guides = new THREE.Mesh(geom, mat);
      guides.frustumCulled = false;
      guideMaterials.push(mat);
      scene.add(guides);
    }
  }
  let renderer: THREE.WebGLRenderer | undefined;
  let mapInstance: Parameters<NonNullable<CustomLayerInterface["onAdd"]>>[0];
  return {
    id: "project-native-ramps",
    type: "custom",
    renderingMode: three || nativeModel ? "3d" : "2d",
    onAdd(map, gl) {
      mapInstance = map;
      renderer = new THREE.WebGLRenderer({
        canvas: map.getCanvas(),
        context: gl as WebGL2RenderingContext,
      });
      renderer.autoClear = false;
    },
    render(gl, args) {
      if (!renderer) return;
      const opacity = review
        ? 1
        : zoomFade(mapInstance.getZoom(), ROOM_DETAIL_START, ROOM_DETAIL_END);
      if (!opacity) return;
      platformMaterial.opacity = opacity;
      platformMaterial.transparent = opacity < 1;
      material.opacity = opacity;
      material.transparent = opacity < 1;
      unreviewedMaterial.opacity = opacity;
      unreviewedMaterial.transparent = opacity < 1;
      planMaterial.opacity = opacity;
      planMaterial.transparent = opacity < 1;
      unreviewedPlanMaterial.opacity = opacity;
      unreviewedPlanMaterial.transparent = opacity < 1;
      camera.projectionMatrix
        .fromArray(args.defaultProjectionData.mainMatrix as number[])
        .multiply(transform);
      const range = gl.getParameter(gl.DEPTH_RANGE) as Float32Array;
      renderer.resetState();
      gl.depthRange(range[0], range[1]);
      renderer.render(scene, camera);
      renderer.resetState();
    },
    onRemove() {
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      platformMaterial.dispose();
      material.dispose();
      unreviewedMaterial.dispose();
      planMaterial.dispose();
      unreviewedPlanMaterial.dispose();
      for (const mat of guideMaterials) mat.dispose();
      routeMaterial.dispose();
      renderer?.dispose();
    },
  };
}
