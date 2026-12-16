import type { FeatureCollection, Position } from "geojson";
import type {
  FilterSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
} from "maplibre-gl";

type Pixel = { x: number; y: number };
type Segment = [Pixel, Pixel];

function overlaps([a, b]: Segment, { x, y }: Pixel, w: number, h: number) {
  // Separating axes of a segment and an axis-aligned, centred label box.
  // Testing the diagonal as well as the bounds avoids hiding an entire bend.
  if (
    x + w < Math.min(a.x, b.x) ||
    x - w > Math.max(a.x, b.x) ||
    y + h < Math.min(a.y, b.y) ||
    y - h > Math.max(a.y, b.y)
  )
    return false;
  const dx = b.x - a.x,
    dy = b.y - a.y;
  return (
    Math.abs(dx * (y - a.y) - dy * (x - a.x)) <=
    Math.abs(dx) * h + Math.abs(dy) * w
  );
}

// Noto Sans Regular advances in the local 24 px glyph set. The digits, dash
// and S in stair numbers use 13, 7 and 13 respectively. Approximate prose
// without loading a browser font or measuring DOM text during camera moves.
function widthEm(text: string) {
  let width = 0;
  for (const c of text)
    width += /[- .ilI,]/.test(c)
      ? 7
      : /[MWmw]/.test(c)
        ? 20
        : /[A-RT-Z]/.test(c)
          ? 15
          : 13;
  return width / 24;
}

function covered(
  map: MapLibreMap,
  lines: FeatureCollection,
  labels: FeatureCollection,
  preview: boolean,
) {
  const project = ([lng, lat]: Position) => map.project([lng, lat]);
  const segments: Segment[] = [];
  for (const { geometry } of lines.features) {
    if (geometry.type !== "LineString") continue;
    const points = geometry.coordinates.map(project);
    for (let i = 1; i < points.length; i++)
      segments.push([points[i - 1], points[i]]);
  }
  const zoom = map.getZoom();
  const t = Math.min(1, Math.max(0, (zoom - 18) / 3));
  const hidden = new Set<string>();
  for (const { properties: p, geometry } of labels.features) {
    if (!p?.key || geometry.type !== "Point" || (!preview && !p.compactName))
      continue;
    const point = project(geometry.coordinates);
    const size = preview ? 11 : p.landmark ? 14 + 3 * t : 10 + 2 * t;
    const text = !preview && zoom < p.fullNameZoom ? p.compactName : p.name;
    if (!text) continue;
    const widths = String(text).split("\n").map(widthEm);
    const rows = widths.reduce((n, w) => n + Math.max(1, Math.ceil(w / 10)), 0);
    // Both 2D routes use an 8 px halo, and the numbers use a 1 px halo.
    const w = (size * Math.min(10, Math.max(...widths))) / 2 + 5;
    const h = size * (0.42 + 0.6 * (rows - 1)) + 5;
    if (segments.some((s) => overlaps(s, point, w, h))) hidden.add(p.key);
  }
  return [...hidden];
}

/** Suppress only covered room numbers on the current 2D central route.
 * Use source anchors, never rendered symbols, so hidden labels cannot cause
 * an alternating filter. Sources, picks, directions and 3D stay independent. */
export function watchCampusRouteLabels(
  map: MapLibreMap,
  lines: FeatureCollection,
) {
  if (lines.features.length === 0) return;
  const target = [
    ["visitor-plan-labels-symbol", "visitor-plan-labels"],
    ["visitor-room-preview-labels", "visitor-room-preview-labels"],
    ["project-label", "project-labels"],
  ].find(([id]) => map.getLayer(id));
  if (!target) return;
  const [id, sourceId] = target;
  const layer = map.getLayer(id);
  const labels = map.getSource<GeoJSONSource>(sourceId)?.serialize().data;
  if (
    !layer ||
    !labels ||
    typeof labels === "string" ||
    labels.type !== "FeatureCollection"
  )
    return;
  const preview = id === "visitor-room-preview-labels";
  // These three layers own no filter in the normal visitor style. Leave a
  // future filtered layer alone rather than replacing its selection rules.
  if (map.getFilter(id) != null) return;
  let previous: string[] = [];
  const current = () => map.style && map.getLayer(id) === layer;
  const update = () => {
    if (!current()) return;
    const keys = covered(map, lines, labels, preview);
    if (
      keys.length === previous.length &&
      keys.every((key, i) => key === previous[i])
    )
      return;
    previous = keys;
    if (keys.length === 0) {
      map.setFilter(id, null);
      return;
    }
    const keep: FilterSpecification = [
      "!",
      [
        "all",
        ["has", preview ? "name" : "compactName"],
        ["in", ["get", "key"], ["literal", keys]],
      ],
    ];
    map.setFilter(id, keep);
  };
  // MapLibre emits moveend after a resize, a fit, zoom or rotation. Never
  // subscribe to render, idle, sourcedata or style events from setFilter.
  update();
  map.on("moveend", update);
  return () => {
    map.off("moveend", update);
    if (previous.length > 0 && current()) map.setFilter(id, null);
  };
}
