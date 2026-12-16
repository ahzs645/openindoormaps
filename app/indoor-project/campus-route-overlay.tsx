import { watchCampusRouteLabels } from "./campus-route-labels";
import { useEffect } from "react";
import type { GeoJSONSource } from "maplibre-gl";
import type { FeatureCollection, Geometry } from "geojson";
import { useMap } from "~/components/map/map";
import { mapReady } from "~/components/map/map-ready";
import { nativeRampLayer } from "./ramp-layer";
import { geographicPoint, type ProjectRoute } from "./routing";
import type { IndoorDataset } from "./contract";

// Both the progressive visitor and full-project overview use the same
// geometry while the prepared floor is loading. This does not infer a route.
export function RouteOverlay({
  data,
  route,
  levels,
  three,
  physicalHeights,
  datumFeet,
}: {
  data: IndoorDataset;
  route: ProjectRoute | null;
  levels: number[];
  three: boolean;
  physicalHeights: boolean;
  datumFeet: number;
}) {
  const { map, isLoaded } = useMap();
  useEffect(() => {
    if (!mapReady(map, isLoaded)) return;
    const id = "project-visitor-route";
    if (three && physicalHeights && route) {
      // Reuse the established round ribbon and source endpoint heights. This
      // route-only dataset carries no ramp bodies and confers no route policy.
      const layer = nativeRampLayer(
        data,
        levels,
        "all",
        true,
        false,
        route,
        false,
        true,
        { physicalHeights: true, datumFeet },
      );
      const routeId = `${id}-3d`;
      map.addLayer({ ...layer, id: routeId });
      return () => {
        if (map.getStyle() && map.getLayer(routeId)) map.removeLayer(routeId);
      };
    }
    const geometry: FeatureCollection<Geometry> = {
      type: "FeatureCollection",
      features: (route?.paths ?? [])
        .filter((p) => p.levelIds.some((id) => levels.includes(id)))
        .map((path) => ({
          type: "Feature",
          properties: {},
          geometry: {
            type: "LineString",
            coordinates: path.pointsFeet.map((point) =>
              geographicPoint(data, point),
            ),
          },
        })),
    };
    const existing = map.getSource(id) as GeoJSONSource | undefined;
    if (existing) existing.setData(geometry);
    else {
      map.addSource(id, {
        type: "geojson",
        data: geometry,
        tolerance: 0,
        maxzoom: 23,
      });
      map.addLayer({
        id: id + "-halo",
        type: "line",
        source: id,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffffff", "line-width": 8 },
      });
      map.addLayer({
        id,
        type: "line",
        source: id,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color":
            route && "campusChanges" in route ? "#073BB9" : "#38b5eb",
          "line-width": 5,
        },
      });
    }
    map.moveLayer(id + "-halo");
    map.moveLayer(id);
    const restoreLabels =
      !three && route && "campusChanges" in route
        ? watchCampusRouteLabels(map, geometry)
        : undefined;
    return () => {
      restoreLabels?.();
      if (!map.getStyle()) return;
      if (map.getLayer(id + "-halo")) map.removeLayer(id + "-halo");
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
    };
  }, [map, isLoaded, data, route, levels, three, physicalHeights, datumFeet]);
  return null;
}
