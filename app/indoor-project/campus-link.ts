import adjustedLevels from "../campus-map/arrival-planes.json";
/** Links from a matching UNBC project into the independent four-floor model.
 * Only public place identities and the requested screening profile are carried.
 * The atlas resolves the keys against its own directory and recomputes access.
 */
export const CAMPUS_SOURCE = {
  modelSha256:
    "8c294549ee667ed7aba38f1f4f3a53514dae7544af97f0157ee8187dd8702178",
  roomsSha256:
    "fa8412e7c44aa16c083cb4dd5238a533c4dfeff62f818ae855bb0968c600a5a9",
} as const;

export function matchesCampusSource(source: unknown): boolean {
  return (
    !!source &&
    typeof source === "object" &&
    "modelSha256" in source &&
    "roomsSha256" in source &&
    source.modelSha256 === CAMPUS_SOURCE.modelSha256 &&
    source.roomsSha256 === CAMPUS_SOURCE.roomsSha256
  );
}

export type CampusFloor = "1" | "2" | "3" | "4" | "B";
export type CampusProfile = "walk" | "nosteps" | "strict";

// Source levels are kept separate for routing, including the short rises.
// Level 1.5 belongs to the first-floor view as a reference only.
const levelViews = new Map<number, CampusFloor>([
  [1_450_417, "1"],
  [311, "1"],
  [1_487_816, "1"],
  [1_425_915, "1"],
  [694, "2"],
  [400_176, "3"],
  [1_487_353, "3"],
  [402_367, "4"],
  [2_295_121, "B"],
]);

export function campusFloorForLevels(
  levelIds: readonly number[] | null | undefined,
): CampusFloor | null {
  if (!Array.isArray(levelIds) || levelIds.length === 0) return null;
  const floor = levelViews.get(levelIds[0]);
  return floor && levelIds.every((id) => levelViews.get(id) === floor)
    ? floor
    : null;
}

export type CampusSelection = {
  from?: string | null;
  to?: string | null;
  place?: string | null;
  mode?: "public" | "accessible" | CampusProfile;
  levelIds?: readonly number[] | null;
};

// The atlas labels a safe hall point near the Rotunda opening. In a
// source project that reference has the same key as a non-walkable area.
// Give it a separate central-only key. The area itself remains blocked.
export const rotundaWalkway = {
  key: "approach:04-445:hall",
  atlasKey: "rm-402367-0f7849c1a3fd",
  station: 4852,
} as const;
export function atlasTarget(key: string) {
  return key === rotundaWalkway.key ? rotundaWalkway.atlasKey : key;
}
const keyPattern =
  /^(?:rm-\d{3,7}-[0-9a-f]{12}|approach:04-(?:127|420):hall|landing:07-239:(?:2375155|2374473):upper|landing:ramp:\d{7}:(?:lower|upper)|landing:local:\d{2}:\d{3,7}:\d{2}:\d{3,7}:\d{7}:\d+)$/;
// An access-review point can be inspected in the atlas, never submitted
// as a visitor start or destination.
function validPlaceKey(field: string, value: string) {
  return (
    value === rotundaWalkway.key ||
    keyPattern.test(value) ||
    (field === "place" && /^approach:04-(?:109|118|121):hall$/.test(value))
  );
}
const allowed = new Set(["from", "to", "place", "floor", "profile"]);
const inputs = new Set(["from", "to", "place", "mode", "levelIds"]);

/** Accept the exact link grammar in either browser or hash-router hosting.
 * Empty search opens the default atlas. Invalid links must show a warning.
 */
export function campusViewerHash(search: string): string | null {
  if (search === "" || search === "?") return "";
  if (typeof search !== "string" || search.length > 512 || /[\s#]/.test(search))
    return null;
  const params = new URLSearchParams(search);
  if (params.size === 0) return null;
  for (const [field, value] of params) {
    if (!allowed.has(field) || params.getAll(field).length !== 1) return null;
    if (field === "profile") {
      if (!["walk", "nosteps", "strict"].includes(value)) return null;
    } else if (field === "floor") {
      if (!["1", "2", "3", "4", "B"].includes(value)) return null;
    } else if (!validPlaceKey(field, value)) return null;
  }
  const endpoints = params.has("from") || params.has("to");
  if (
    (params.has("place") && endpoints) ||
    (params.has("floor") && (endpoints || params.has("place"))) ||
    (!params.has("profile") && (endpoints || params.has("place")))
  )
    return null;
  for (const field of ["from", "to", "place"]) {
    const value = params.get(field);
    if (value === rotundaWalkway.key) params.set(field, atlasTarget(value));
  }
  return "#handoff?" + params.toString();
}

/** Pass a selected place OR an incomplete/complete journey. A selection
 * determines its own floor. Use the current native levels when browsing.
 */
export function campusProjectLink(
  source: unknown,
  selection: CampusSelection = {},
): string | null {
  if (
    !matchesCampusSource(source) ||
    !selection ||
    typeof selection !== "object" ||
    Array.isArray(selection) ||
    Object.keys(selection).some((key) => !inputs.has(key))
  )
    return null;
  const params = new URLSearchParams();
  for (const key of ["from", "to", "place"] as const) {
    const value = selection[key];
    if (value == null || value === "") continue;
    if (
      typeof value !== "string" ||
      value.length > 96 ||
      !validPlaceKey(key, value)
    )
      return null;
    params.set(key, value);
  }
  if (params.size === 0 && selection.levelIds != null) {
    const floor = campusFloorForLevels(selection.levelIds);
    if (!floor) return null;
    params.set("floor", floor);
  }
  const mode = selection.mode === undefined ? "public" : selection.mode;
  if (typeof mode !== "string") return null;
  params.set(
    "profile",
    mode === "accessible" ? "strict" : mode === "public" ? "walk" : mode,
  );
  const search = "?" + params.toString();
  return campusViewerHash(search) ? "/projects/campus" + search : null;
}

/** Use existing whole-floor scopes for campus navigation. Never merge the
 * physically distinct levels in a scope, or discard extra detail scopes. */
export function campusFloorChoices<
  T extends { id: string; levelIds: readonly number[] },
>(scopes: readonly T[], sourceLevel?: number) {
  const main: T[] = [];
  const reference = 1_425_915;
  const occupied = (scope: T) =>
    scope.levelIds.filter((level) => level !== reference).length;
  for (const floor of ["1", "2", "3", "4"] as const) {
    const candidates = scopes.filter(
      (s) => campusFloorForLevels(s.levelIds) === floor && occupied(s) > 0,
    );
    // Prefer all occupied planes, including both ends of the short rises.
    // The +3 m reference adds no central stops and has its own detail view.
    candidates.sort(
      (a, b) =>
        occupied(b) - occupied(a) || a.levelIds.length - b.levelIds.length,
    );
    const first = candidates[0];
    if (first) main.push(first);
  }
  const other = scopes.filter((s) => !main.includes(s));
  const selected =
    sourceLevel === undefined
      ? undefined
      : ((sourceLevel === reference
          ? scopes.find(
              (s) => s.levelIds.length === 1 && s.levelIds[0] === reference,
            )
          : undefined) ??
        [...main, ...other].find((s) => s.levelIds.includes(sourceLevel)));
  return { main, other, preferred: selected ?? main[0] ?? other[0] };
}

const stopLevels: ReadonlyMap<string, number> = new Map(
  Object.entries(adjustedLevels),
);
/** Give visitors a campus floor and a short height cue. The original
 * levelId, native geometry and heights for route calculations are unchanged.
 */
export function campusLevelName(
  nativeId: number,
  key?: string,
): string | undefined {
  const level = (key && stopLevels.get(key)) || nativeId;
  const floor = campusFloorForLevels([level]);
  if (!floor) return;
  if (floor === "B") return "Basement";
  switch (level) {
    case 1_450_417: {
      return "Floor 1 · lower level (−1 m)";
    }
    case 1_487_816: {
      return "Floor 1 · raised level (+1 m)";
    }
    case 1_425_915: {
      return "Floor 1 · reference level";
    }
    case 1_487_353: {
      return "Floor 3 · upper level (+1.7 m)";
    }
    default: {
      return "Floor " + floor;
    }
  }
}
export function campusScopeDetail(levelIds: readonly number[], label: string) {
  if (campusFloorForLevels(levelIds) !== "1") return label;
  if (levelIds.length === 1 && levelIds[0] === 1_425_915)
    return "Floor 1 · reference level";
  if (levelIds.length === 4 && levelIds.includes(1_425_915))
    return "Floor 1 · occupied levels and reference";
  if (levelIds.length === 3 && !levelIds.includes(1_425_915))
    return "Floor 1 · occupied levels";
  return label;
}
