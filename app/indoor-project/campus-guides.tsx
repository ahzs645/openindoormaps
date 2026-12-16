import type { ProjectRoute } from "./routing";
import { useEffect, useMemo } from "react";
import { useMap } from "~/components/map/map";
import { mapReady } from "~/components/map/map-ready";
import { campusLandingLayer } from "./campus-landing-layer";
import { campusHallways } from "./campus-hallways";
import { nativeRampLayer } from "./ramp-layer";
import { floorHeightDatum } from "./relative-heights";
import type { IndoorDataset } from "./contract";

/** Same guides and floor selection as the full project. A scope can replace its
 * overview with a decoded floor without unmounting the map. Keep the active
 * route above either rendering and release only this component's own sources. */
export function CampusGuides({
  data,
  levels,
  building,
  excluded,
  measured = false,
  avoidLifts = false,
  physical,
  datum,
  route,
}: {
  data: IndoorDataset;
  levels: number[];
  building: string;
  excluded: readonly number[];
  measured?: boolean;
  avoidLifts?: boolean;
  physical: boolean;
  datum?: number;
  route?: ProjectRoute | null;
}) {
  const { map, isLoaded } = useMap();
  const guides = useMemo(
    () =>
      campusHallways(data, levels, building, excluded, measured, avoidLifts),
    [data, levels, building, excluded, measured, avoidLifts],
  );
  useEffect(() => {
    if (!mapReady(map, isLoaded) || !guides) return;
    const id = "project-visitor-central",
      pins = id + "-stops",
      line = id + "-lines",
      elevation = id + "-physical";
    const before = [
      "project-visitor-route-halo",
      "project-visitor-route",
      "project-visitor-route-3d",
    ].find((k) => map.getLayer(k));
    if (physical) {
      const layer = nativeRampLayer(
        data,
        levels,
        building,
        true,
        false,
        null,
        false,
        true,
        {
          physicalHeights: true,
          datumFeet: datum ?? floorHeightDatum(data, levels),
        },
        guides,
      );
      map.addLayer({ ...layer, id: elevation }, before);
    } else {
      map.addSource(line, {
        type: "geojson",
        data: guides.hallwayPaths,
        tolerance: 0,
        maxzoom: 23,
      });
      map.addLayer(
        {
          id: line,
          source: line,
          type: "line",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": [
              "case",
              ["has", "warning"],
              "#b07721",
              ["==", ["get", "role"], "approach"],
              "#257e74",
              "#087ffc",
            ],
            "line-width": [
              "interpolate",
              ["linear"],
              ["zoom"],
              16,
              0.8,
              19,
              ["case", ["==", ["get", "role"], "approach"], 1.4, 2.8],
              22,
              ["case", ["==", ["get", "role"], "approach"], 2, 4.2],
            ],
          },
        },
        before,
      );
    }
    map.addLayer(
      campusLandingLayer(
        pins,
        guides,
        data,
        physical ? (datum ?? floorHeightDatum(data, levels)) : undefined,
        route,
        levels,
        building,
      ),
      before,
    );
    return () => {
      if (!map.getStyle()) return;
      for (const name of [pins, elevation, line])
        if (map.getLayer(name)) map.removeLayer(name);
      if (map.getSource(line)) map.removeSource(line);
    };
  }, [map, isLoaded, guides, physical, datum, building, levels, data, route]);
  return null;
}
