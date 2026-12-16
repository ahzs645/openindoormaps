import { useEffect } from "react";
import { Marker } from "maplibre-gl";
import { useMap } from "~/components/map/map";
import { mapReady } from "~/components/map/map-ready";
import { campusStopPoint, campusHallStop } from "./campus-hallways";
import type { IndoorDataset } from "./contract";

/** A selected hall stop has no native polygon to highlight. Mark only the
 * selected point in plan view, without adding a transfer symbol. */
export function CampusUpperHall({
  data,
  selected,
  levels,
  building,
}: {
  data: IndoorDataset;
  selected: string;
  levels: readonly number[];
  building: string;
}) {
  const { map, isLoaded } = useMap();
  useEffect(() => {
    const stop = campusHallStop(selected, data);
    if (
      !stop ||
      !levels.includes(stop.levelId) ||
      (building !== "all" && building !== stop.building) ||
      !mapReady(map, isLoaded)
    )
      return;
    const point = campusStopPoint(data, {
      key: selected,
      levelId: stop.levelId,
    });
    if (!point) return;
    const element = document.createElement("span");
    element.className = "campus-upper-hall";
    element.textContent =
      stop.number + (stop.upper ? " · upper hall" : " · no room entry");
    const marker = new Marker({ element, anchor: "bottom" })
      .setLngLat(point)
      .addTo(map);
    return () => {
      marker.remove();
    };
  }, [map, isLoaded, data, selected, levels, building]);
  return null;
}
