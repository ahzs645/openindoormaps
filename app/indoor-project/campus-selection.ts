import type { CampusProfile } from "./campus-link";

type Stops = { start: string; end: string };
export type PausedTrip = {
  owner: object;
  original: Stops;
  remaining: Stops;
  profile: CampusProfile;
  mode: "accessible" | "public";
};
type Preferences = {
  central: CampusProfile | null;
  next: CampusProfile | null;
  mode: "accessible" | "public";
};
/** Keep a pair across a view change, never across a project change or an
 * edit to the remaining endpoints. Each network rechecks both endpoints. */
export function selectTrip(
  owner: object,
  current: Stops,
  prefs: Preferences,
  accepts: (key: string) => boolean,
  paused?: PausedTrip,
) {
  let { next, mode } = prefs;
  const restore =
    next !== null &&
    prefs.central === null &&
    paused?.owner === owner &&
    paused.remaining.start === current.start &&
    paused.remaining.end === current.end
      ? paused
      : undefined;
  const pair = restore?.original ?? current;
  const start = pair.start && accepts(pair.start) ? pair.start : "";
  const end = pair.end && accepts(pair.end) ? pair.end : "";
  const cleared = pair.start !== start || pair.end !== end;
  if (next === null && prefs.central && prefs.central !== "walk")
    mode = "accessible";
  if (restore && mode === restore.mode) next = restore.profile;
  const save =
    prefs.central && next === null
      ? {
          owner,
          original: current,
          remaining: { start, end },
          profile: prefs.central,
          mode,
        }
      : undefined;
  const notice = cleared
    ? save
      ? "Choose replacement stops for this network. Switch back to Central hallways to restore your trip."
      : "Choose a replacement for each unavailable stop."
    : "";
  return { start, end, next, mode, save, notice };
}
