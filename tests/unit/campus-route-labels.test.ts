import assert from "node:assert/strict";
import test from "node:test";
import type { FeatureCollection } from "geojson";
import type { FilterSpecification, Map as MapLibreMap } from "maplibre-gl";
import { featureFilter } from "@maplibre/maplibre-gl-style-spec";
import { watchCampusRouteLabels } from "../../app/indoor-project/campus-route-labels";

const number = (key: string, name: string, x: number, y: number) => ({
  type: "Feature" as const,
  properties: {
    key,
    compactName: name,
    name: name + "\nStair 4",
    fullNameZoom: 22,
  },
  geometry: { type: "Point" as const, coordinates: [x, y] },
});
const path = (...legs: number[][][]): FeatureCollection => ({
  type: "FeatureCollection",
  features: legs.map((coordinates) => ({
    type: "Feature",
    geometry: { type: "LineString", coordinates },
    properties: {},
  })),
});
function mockMap(id: string, labels: FeatureCollection) {
  let layer = {};
  const events = new Map<string, () => void>();
  const changes: (FilterSpecification | null)[] = [];
  const factor = { scale: 1, zoom: 21 };
  const map = {
    style: {},
    getLayer: (name: string) => (id === name ? layer : undefined),
    getSource: () => ({ serialize: () => ({ data: labels }) }),
    getZoom: () => factor.zoom,
    project: ([x, y]: number[]) => ({
      x: x * factor.scale,
      y: y * factor.scale,
    }),
    getFilter: () => changes.at(-1),
    setFilter: (name: string, f: FilterSpecification | null) => {
      assert.equal(name, id);
      changes.push(f);
    },
    on: (name: string, fn: () => void) => events.set(name, fn),
    off: (name: string, fn: () => void) => {
      assert.equal(events.get(name), fn);
      events.delete(name);
    },
  };
  const kept = () => {
    const filter = featureFilter(changes.at(-1) ?? undefined);
    return labels.features
      .filter((f) =>
        filter.filter(
          { zoom: factor.zoom },
          { type: "Point", properties: f.properties! },
        ),
      )
      .map((f) => f.properties?.key);
  };
  return {
    map: map as unknown as MapLibreMap,
    changes,
    events,
    factor,
    kept,
    replace: () => {
      layer = {};
    },
  };
}

for (const id of ["project-label", "visitor-plan-labels-symbol"]) {
  test(
    id + " hides only the number crossed by the fitted Floor 1 stair line",
    () => {
      // Projected CSS pixels from the 1376 x 960 fit of 10-1012 → 10-4012.
      const numbers = [
        number("stair", "10-S104", 875, 434),
        number("north", "10-1020", 466, 471),
        number("office", "10-1016", 723, 552),
        number("storage", "10-1010", 994, 606),
        number("origin", "10-1012", 801, 827),
        number("other-floor", "10-S104", 1000, 434),
      ];
      const labels: FeatureCollection = {
        type: "FeatureCollection",
        features: [
          ...numbers,
          {
            ...numbers[0],
            properties: { key: "stair", name: "Overview" },
          },
        ],
      };
      const lines = path([
        [788, 711],
        [793, 697],
        [848, 713],
        [888, 557],
        [910, 482],
        [848, 464],
        [900, 272],
        [968, 291],
        [914, 483],
      ]);
      const copy = JSON.stringify([labels, lines]);
      const h = mockMap(id, labels);
      const cleanup = watchCampusRouteLabels(h.map, lines);
      assert.deepEqual([...h.events.keys()], ["moveend"]);
      assert.deepEqual(h.kept(), [
        "north",
        "office",
        "storage",
        "origin",
        "other-floor",
        "stair",
      ]);
      for (let i = 0; i < 10; i++) h.events.get("moveend")!();
      assert.equal(h.changes.length, 1);
      h.factor.scale = 3;
      h.events.get("moveend")!();
      assert.equal(h.changes.at(-1), null);
      assert.equal(h.kept().length, labels.features.length);
      h.factor.scale = 1;
      h.events.get("moveend")!();
      assert.equal(h.changes.length, 3);
      cleanup!();
      assert.equal(h.changes.at(-1), null);
      assert.equal(h.events.size, 0);
      assert.equal(JSON.stringify([labels, lines]), copy);
    },
  );
}

test("separate legs, reversals, short captions and nearby diagonals stay distinct", () => {
  const labels: FeatureCollection = {
    type: "FeatureCollection",
    features: [
      number("a", "01-111", 50, 50),
      number("b", "01-222", 47, 3),
      number("c", "01-333", 150, 100),
      number("d", "01-444", 0, 100),
    ],
  };
  const paths = [
    [
      [0, 0],
      [100, 100],
    ],
    [
      [200, 100],
      [200, 100],
      [200, 200],
    ],
  ];
  for (const legs of [paths, paths.map((l) => l.slice().reverse()).reverse()]) {
    const h = mockMap("project-label", labels);
    const cleanup = watchCampusRouteLabels(h.map, path(...legs));
    assert.deepEqual(h.kept(), ["b", "c", "d"]);
    cleanup!();
  }
});

test("preview labels use source names and cannot alter the replacement style", () => {
  const labels: FeatureCollection = {
    type: "FeatureCollection",
    features: [
      {
        ...number("a", "01-123", 100, 50),
        properties: { key: "a", name: "01-123" },
      },
      {
        ...number("b", "01-321", 100, 65),
        properties: { key: "b", name: "01-321" },
      },
    ],
  };
  const h = mockMap("visitor-room-preview-labels", labels);
  const cleanup = watchCampusRouteLabels(
    h.map,
    path([
      [80, 50],
      [120, 50],
    ]),
  );
  assert.deepEqual(h.kept(), ["b"]);
  h.replace();
  h.factor.scale = 0.1;
  h.events.get("moveend")!();
  cleanup!();
  assert.equal(h.changes.length, 1);
  assert.equal(h.events.size, 0);
});

test("a different floor or an already filtered layer needs no watcher", () => {
  const labels: FeatureCollection = {
    type: "FeatureCollection",
    features: [number("a", "01-123", 10, 10)],
  };
  const h = mockMap("project-label", labels);
  assert.equal(watchCampusRouteLabels(h.map, path()), undefined);
  h.changes.push(["has", "name"]);
  assert.equal(
    watchCampusRouteLabels(
      h.map,
      path([
        [0, 0],
        [20, 20],
      ]),
    ),
    undefined,
  );
  assert.equal(h.changes.length, 1);
  assert.equal(h.events.size, 0);
});
