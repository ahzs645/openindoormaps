import { CAMPUS_SOURCE, type CampusProfile } from "./campus-link";

/** Both native doors of each vestibule. These can only remove edges. */
const NORTH = ["2293604", "2293631"];
const SOUTH = ["1501543", "1501544"];
export type CampusFilters = Readonly<{
  avoidSills: boolean;
  close1500: boolean;
  close1600: boolean;
}>;
const storageKey = "indoor-route-filters:" + CAMPUS_SOURCE.modelSha256;
let fallback: CampusFilters | undefined;

// Never forward an arbitrary settings object to the worker or the frame.
function checked(value?: Partial<CampusFilters> | null): CampusFilters {
  return {
    avoidSills: value?.avoidSills === true,
    close1500: value?.close1500 === true,
    close1600: value?.close1600 === true,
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

export function campusFilterNote(
  profile: CampusProfile,
  filters: CampusFilters,
) {
  const closed = [
    ...(filters.close1500 ? ["10-1500"] : []),
    ...(filters.close1600 ? ["10-1600"] : []),
  ];
  return [
    profile === "strict" || filters.avoidSills
      ? "Avoiding mapped raised sills."
      : "",
    closed.length > 0 ? "Testing closure of " + closed.join(" and ") + "." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Apply only local restrictions before the checked atlas processes its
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
  const doors = JSON.stringify(closedVestibuleDoors(filters));
  const query = JSON.stringify(hash).replaceAll("<", String.raw`\u003c`);
  return (
    "(settings.closed=db.t.filter(t=>(t.k==='stairs'||t.k==='local-steps')&&" +
    ids +
    ".includes(t.id)).map(t=>t.id).concat(" +
    doors +
    "),settings.avoidSills=" +
    String(filters.avoidSills === true) +
    "," +
    query +
    ")"
  );
}
