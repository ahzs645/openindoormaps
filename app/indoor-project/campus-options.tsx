import {
  useEffect,
  lazy,
  Suspense,
  useCallback,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  campusClosedNames,
  campusDoorTests,
  loadCampusFilters,
  saveCampusFilters,
  type CampusFilters,
} from "./campus-filters";
import { Map } from "lucide-react";
import {
  type CampusSelection,
  type CampusProfile,
  campusProjectLink,
  matchesCampusSource,
} from "./campus-link";
import "./campus-landings.css";
import "../campus-map/campus.css";

const Viewer = lazy(() =>
  import("../campus-map/campus-view").then((m) => ({
    default: m.CampusViewer,
  })),
);
function MapDialog({
  search,
  onBack,
  excluded,
}: {
  search: string;
  onBack: () => void;
  excluded?: readonly number[];
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement)
        previous.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <dialog
      className="campus-modal"
      aria-label="UNBC four-floor map"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onBack();
      }}
    >
      <Suspense
        fallback={
          <button type="button" onClick={onBack}>
            Close campus map
          </button>
        }
      >
        <Viewer search={search} onBack={onBack} excluded={excluded} />
      </Suspense>
    </dialog>,
    document.body,
  );
}

export function useCampusOptions(
  source: unknown,
  excluded?: readonly number[],
) {
  const [state, store] = useState<{ search: string; source: unknown } | null>(
    null,
  );
  const [filters, storeFilters] = useState(loadCampusFilters);
  const changeFilters = (next: CampusFilters) =>
    storeFilters(saveCampusFilters(next));
  const close = useCallback(() => store(null), []);
  const open = (selection: CampusSelection = {}) => {
    if (!matchesCampusSource(source)) return;
    const link = campusProjectLink(source, selection);
    store({
      search: link ? link.slice("/projects/campus".length) : "?unavailable",
      source,
    });
  };
  const dialog =
    state && state.source === source ? (
      <MapDialog onBack={close} search={state.search} excluded={excluded} />
    ) : null;
  return { open, dialog, shown: !!dialog, filters, changeFilters };
}

export function CampusNetworkPicker({
  profile,
  onChange,
  onOpen,
  fallbackMode,
  filters,
  onFilters,
}: {
  profile: CampusProfile | null;
  onChange: (value: CampusProfile | null) => void;
  onOpen: () => void;
  fallbackMode: "accessible" | "public";
  filters: CampusFilters;
  onFilters: (next: CampusFilters) => void;
}) {
  const closed = campusClosedNames(filters);
  const avoidSills = profile === "strict" || filters.avoidSills;
  return (
    <div className="campus-picker" data-testid="campus-options">
      <label>
        Route network
        <select
          aria-label="Route network"
          value={profile ? "central" : "project"}
          onChange={(e) =>
            onChange(
              e.target.value === "central"
                ? fallbackMode === "accessible"
                  ? "strict"
                  : "walk"
                : null,
            )
          }
        >
          <option value="project">Prepared project</option>
          <option value="central">Central hallways</option>
        </select>
      </label>
      {profile && (
        <>
          <label>
            Walking preference
            <select
              aria-label="Central route profile"
              value={profile}
              onChange={(e) => onChange(e.target.value as CampusProfile)}
            >
              <option value="walk">Walking</option>
              <option value="nosteps">Avoid stairs and steps</option>
              <option value="strict">Conservative check</option>
            </select>
          </label>
          <label className="campus-filter">
            <input
              type="checkbox"
              checked={avoidSills}
              disabled={profile === "strict"}
              onChange={(event) =>
                onFilters({ ...filters, avoidSills: event.target.checked })
              }
            />
            Avoid raised door sills
          </label>
          <label className="campus-filter">
            <input
              type="checkbox"
              checked={filters.avoidLifts === true}
              onChange={(event) =>
                onFilters({ ...filters, avoidLifts: event.target.checked })
              }
            />
            Avoid lifts
          </label>
          <label className="campus-filter">
            <input
              type="checkbox"
              disabled={profile !== "walk"}
              checked={profile === "walk" && filters.measured === true}
              aria-describedby="campus-measured-description"
              onChange={(event) =>
                onFilters({ ...filters, measured: event.target.checked })
              }
            />
            Measured stairs
          </label>
          <p id="campus-measured-description">
            {profile === "walk"
              ? "Adds 11 modeled flights. Check access, doors and landings on site."
              : "Extra stair flights are available for Walking only."}
          </p>
          <details className="campus-profile-guide campus-closures">
            <summary>
              {closed.length > 0
                ? closed.length > 2
                  ? "Testing " + closed.length + " closures"
                  : "Testing closure of " + closed.join(" and ")
                : "Test door closures"}
            </summary>
            <p>
              Simulate closures for directions in this tab. Each Building 10
              vestibule test closes both of its doors.
            </p>
            <label className="campus-filter">
              <input
                type="checkbox"
                checked={filters.close1500}
                onChange={(event) =>
                  onFilters({ ...filters, close1500: event.target.checked })
                }
              />
              Close 10-1500 · north vestibule
            </label>
            <label className="campus-filter">
              <input
                type="checkbox"
                checked={filters.close1600}
                onChange={(event) =>
                  onFilters({ ...filters, close1600: event.target.checked })
                }
              />
              Close 10-1600 · south vestibule
            </label>
            {campusDoorTests.map(({ key, label }) => (
              <label key={key} className="campus-filter">
                <input
                  type="checkbox"
                  checked={filters[key] === true}
                  onChange={(event) =>
                    onFilters({ ...filters, [key]: event.target.checked })
                  }
                />
                Close {label}
              </label>
            ))}
          </details>
          <details className="campus-profile-guide">
            <summary>How landings and stops work</summary>
            <p>
              Directions end at the mapped hallway stop or doorway. Measured
              stairs can shorten a walk between floors. Choose Avoid lifts to
              test a path without them.
            </p>
            <p>
              Tap a landing for directions. “Up 1 m on Floor 1” stays on the
              same floor. “Up to Floor 2” changes floors.
            </p>
          </details>
          {profile === "nosteps" && !avoidSills && (
            <p>
              Raised thresholds can remain, including 50 mm sills in Buildings
              05 and 09.
            </p>
          )}
          {profile === "strict" && (
            <p>
              The conservative check always avoids mapped raised sills. It also
              excludes uncertain lift stops, low contacts and ramps outside the
              screening limits.
            </p>
          )}
          <p>
            Check access and equipment before travel. Step-free access is
            unconfirmed.
          </p>
        </>
      )}
      <button type="button" className="campus-launch" onClick={onOpen}>
        <Map size={16} />
        Four-floor campus map
      </button>
    </div>
  );
}
export function CampusPathLegend() {
  return (
    <div className="project-path-legend" aria-label="Central hallway legend">
      <span>
        <i style={{ borderTop: "3px solid #087ffc" }} />
        Shared hallway
      </span>
      <span>
        <i style={{ borderTop: "2px solid #257e74" }} />
        Door approach
      </span>
      <span>
        <i style={{ borderTop: "3px solid #b07721" }} />
        Check through access
      </span>
      <p>
        Blue lines show the walking network. Directions use your selected
        preference. Confirm lift service in Library East and the raised
        Conference Centre wing.
      </p>
    </div>
  );
}
