import { CAMPUS_SOURCE, type CampusProfile } from "./campus-link";

// Only the general reminder is optional. Keep all path and filter warnings.
export const campusAccessReminder =
  import.meta.env?.VITE_CAMPUS_ACCESS_REMINDER === "true"
    ? "Verify access on site."
    : "";

/** Both native doors of each vestibule. These can only remove edges. */
const NORTH = ["2293604", "2293631"];
const SOUTH = ["1501543", "1501544"];
export type CampusFilters = Readonly<{
  avoidSills: boolean;
  close1500: boolean;
  close1600: boolean;
  measured?: boolean;
  avoidLifts?: boolean;
  closeSideDoor?: boolean;
  closeWestLanding?: boolean;
  close149?: boolean;
  close140?: boolean;
  closeWest10?: boolean;
  closeEast10?: boolean;
}>;
const storageKey = "indoor-route-filters:" + CAMPUS_SOURCE.modelSha256;
let fallback: CampusFilters | undefined;

// Never forward an arbitrary settings object to the worker or the frame.
function checked(value?: Partial<CampusFilters> | null): CampusFilters {
  return {
    avoidSills: value?.avoidSills === true,
    close1500: value?.close1500 === true,
    close1600: value?.close1600 === true,
    measured: value?.measured === true,
    avoidLifts: value?.avoidLifts === true,
    closeSideDoor: value?.closeSideDoor === true,
    closeWestLanding: value?.closeWestLanding === true,
    close149: value?.close149 === true,
    close140: value?.close140 === true,
    closeWest10: value?.closeWest10 === true,
    closeEast10: value?.closeEast10 === true,
  };
}

export const defaultCampusFilters = checked();

export function loadCampusFilters(): CampusFilters {
  if (fallback) return fallback;
  try {
    return checked(
      JSON.parse(globalThis.sessionStorage.getItem(storageKey) ?? "null"),
    );
  } catch {
    return defaultCampusFilters;
  }
}

export function saveCampusFilters(value: CampusFilters): CampusFilters {
  const filters = checked(value);
  try {
    globalThis.sessionStorage.setItem(storageKey, JSON.stringify(filters));
    fallback = undefined;
  } catch {
    // Keep settings between the bundled pages if browser storage is blocked.
    fallback = filters;
  }
  return filters;
}

export function closedVestibuleDoors(filters: CampusFilters): string[] {
  return [
    ...(filters.close1500 === true ? NORTH : []),
    ...(filters.close1600 === true ? SOUTH : []),
  ];
}

export const campusDoorTests = [
  { key: "closeSideDoor", label: "08 side door · 1948987", id: "1948987" },
  {
    key: "closeWestLanding",
    label: "08 west landing · 1630256",
    id: "1630256",
  },
  { key: "close149", label: "08-149 south link · 2014854", id: "2014854" },
  { key: "close140", label: "08-140 north link · 2014934", id: "2014934" },
  { key: "closeWest10", label: "08–10 west door · 1501580", id: "1501580" },
  { key: "closeEast10", label: "08–10 east door · 1501582", id: "1501582" },
] as const;

export function closedCampusLinks(filters: CampusFilters): string[] {
  return [
    ...closedVestibuleDoors(filters),
    ...(filters.avoidLifts === true ? ["elevator"] : []),
    ...campusDoorTests
      .filter(({ key }) => filters[key] === true)
      .map(({ id }) => id),
  ];
}

export function campusClosedNames(filters: CampusFilters) {
  return [
    ...(filters.close1500 ? ["10-1500"] : []),
    ...(filters.close1600 ? ["10-1600"] : []),
    ...campusDoorTests
      .filter(({ key }) => filters[key] === true)
      .map(({ label }) => label.split(" · ")[0]),
  ];
}

export function campusFilterNote(
  profile: CampusProfile,
  filters: CampusFilters,
) {
  const closed = campusClosedNames(filters);
  return [
    filters.avoidLifts ? "Avoiding lifts." : "",
    filters.measured === true && profile === "walk"
      ? "Measured stairs enabled. Confirm access on site."
      : "",
    profile === "strict" || filters.avoidSills
      ? "Avoiding mapped raised sills."
      : "",
    closed.length > 0 ? "Testing closure of " + closed.join(" and ") + "." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Apply only known local settings before the checked atlas processes its
 * original handoff. Nothing in the URL can select a door, setting or grant. */
export function campusFilterHandoff(
  hash: string,
  excluded: readonly number[],
  filters: CampusFilters,
) {
  const stairs = new Set(
    excluded.filter((id) => Number.isSafeInteger(id) && id > 0).map(String),
  );
  const ids = JSON.stringify([...stairs]);
  const doors = JSON.stringify(closedCampusLinks(filters));
  const measured =
    filters.measured === true &&
    hash.startsWith("#handoff?") &&
    new URLSearchParams(hash.slice(9)).get("profile") === "walk";
  const query = JSON.stringify(hash).replaceAll("<", String.raw`\u003c`);
  return (
    "(settings.closed=" +
    ids +
    ".filter(id=>db.t.some(t=>(t.k==='stairs'||t.k==='local-steps')&&(t.id===id||t.nativeId===id))).concat(" +
    doors +
    "),settings.avoidSills=" +
    String(filters.avoidSills === true) +
    (measured ? ",settings.measured=true" : "") +
    "," +
    query +
    ")"
  );
}
