import { campusProjectLink, type CampusProfile } from "./campus-link";

type HostSelection = {
  source: unknown;
  start: string;
  end: string;
  mode: "public" | "accessible";
  central: CampusProfile | null;
};

/** Build an internal React Router path for the matching bundled maps.
 * BASE_URL may be "/", a Pages subfolder, or "./" for a relocatable hash app.
 * Rebuild the query so no grant, trial, remote package or session state crosses.
 */
export function campusHostPath(
  target: "indoor" | "visitor",
  base: string,
  state?: HostSelection,
  hasVisitor = true,
) {
  const query = new URLSearchParams();
  if (target === "indoor") {
    query.set("package", base + "data/unbc-full/project.json");
    query.set("view", "2d");
  }
  if (target === "visitor" || hasVisitor)
    query.set("manifest", base + "data/unbc/manifest.json");
  if (
    state &&
    campusProjectLink(state.source, {
      from: state.start,
      to: state.end,
      mode: state.central ?? state.mode,
    })
  ) {
    if (state.start) query.set("from", state.start);
    if (state.end) query.set("to", state.end);
    if (state.mode === "accessible") query.set("accessible", "1");
    if (state.central) {
      query.set("central", state.central);
      if (target === "indoor") query.set("paths", "1");
    }
  }
  return "/projects/" + target + "?" + query.toString();
}
