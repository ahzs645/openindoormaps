import type { POI, POIMetadata } from "~/types/poi";

/** Venue metadata stores local photos and marker logos relative to the site root. */
export function localPoiImageUrl(value: unknown): string | null {
  if (typeof value !== "string" || !/^\/assets\/[\w./-]+$/.test(value))
    return null;
  if (value.split("/").includes("..")) return null;
  return import.meta.env.BASE_URL + value.slice(1);
}

/**
 * Flattens a POI GeoJSON feature (from `location.data.pois`) into the
 * {@link POI} shape used by search and the discovery panel.
 */
export function poiFromFeature(feature: GeoJSON.Feature<GeoJSON.Point>): POI {
  const properties = feature.properties ?? {};
  return {
    id: Number(properties.id ?? feature.id),
    name: String(properties.name ?? ""),
    coordinates: feature.geometry.coordinates,
    floor: typeof properties.floor === "number" ? properties.floor : undefined,
    type: properties.type,
    buildingId: properties.building_id,
    metadata: properties.metadata as POIMetadata | undefined,
  };
}

export function findPoiById(
  pois: GeoJSON.FeatureCollection,
  id: number,
): POI | null {
  const feature = pois.features.find(
    (candidate) => Number(candidate.properties?.id ?? candidate.id) === id,
  );
  return feature?.geometry.type === "Point"
    ? poiFromFeature(feature as GeoJSON.Feature<GeoJSON.Point>)
    : null;
}
