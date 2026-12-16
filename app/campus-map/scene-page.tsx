import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRightLeft,
  ChevronDown,
  ChevronUp,
  Focus,
  Minus,
  Plus,
  Route,
  X,
} from "lucide-react";
import {
  campusViewerHash,
  CAMPUS_SOURCE,
  type CampusFloor,
  type CampusProfile,
} from "../indoor-project/campus-link";
import {
  campusFilterNote,
  closedCampusLinks,
  loadCampusFilters,
} from "../indoor-project/campus-filters";
import { loadExcludedStairs } from "../indoor-project/stair-exclusions";
import type { CentralPath, CentralRequest, CentralResponse } from "./solve";
import {
  createCampusView,
  type CampusView,
  type SceneStatus,
} from "./scene-view";
import { floorOf } from "./scene-data";
import scene from "./scene/scene.json";
import places from "./scene/places.json";
import "./scene.css";

const floors: CampusFloor[] = ["4", "3", "2", "1", "B"];
const find = (text: string) =>
  places.find((p) => p.label.toLowerCase() === text.trim().toLowerCase());
function number(key: string | null) {
  return places.find((p) => p.key === key)?.label ?? "";
}
function floorTitle(f: CampusFloor) {
  return f === "B" ? "Basement" : "Floor " + f;
}
export default function CampusScenePage() {
  const { search, pathname } = useLocation();
  const plan = pathname.endsWith("/plan");
  const query = new URLSearchParams(
    campusViewerHash(search) === null ? "" : search,
  );
  const initial = floors.find((f) => f === query.get("floor")) ?? "1";
  const [floor, setFloor] = useState(initial);
  const [from, setFrom] = useState(number(query.get("from")));
  const [to, setTo] = useState(number(query.get("to") ?? query.get("place")));
  const [mode, setMode] = useState<CampusProfile>(
    (query.get("profile") as CampusProfile) ?? "walk",
  );
  const [open, setOpen] = useState(!!(from || to) || window.innerWidth > 760);
  const [message, setMessage] = useState("");
  const [route, setRoute] = useState<CentralPath>();
  const [routing, setRouting] = useState(false);
  const [steps, setSteps] = useState(false);
  const [state, setState] = useState<SceneStatus>("outline");
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<CampusView>();
  const worker = useRef<Worker>();
  const pick = useRef<(s: string) => void>(() => {});
  const a = find(from),
    b = find(to);
  const qs = new URLSearchParams({ profile: mode });
  if (a) qs.set("from", a.key);
  if (b) qs.set("to", b.key);
  if (!a && !b) qs.set("floor", floor);
  const atlas = "/projects/campus?" + qs.toString();
  function clear() {
    worker.current?.terminate();
    worker.current = undefined;
    setMessage("");
    setRoute(undefined);
    setRouting(false);
    map.current?.setRoute(undefined);
  }
  function changeFloor(f: CampusFloor) {
    setFloor(f);
    map.current?.setFloor(f);
  }
  pick.current = (n) => {
    const target = scene.duplicateTargets.find(
      (t) => t.floor === floor && t.number === n,
    );
    const match = places.find(
      (p) =>
        p.number === n &&
        p.floor === floor &&
        (!target || target.key === p.key),
    );
    if (!match) return;
    clear();
    setOpen(true);
    if (!a && b) setFrom(match.label);
    else setTo(match.label);
  };
  useEffect(() => {
    try {
      map.current = createCampusView(host.current!, initial, setState, (n) =>
        pick.current(n),
      );
    } catch {
      setState("unavailable");
    }
    return () => {
      map.current?.dispose();
      worker.current?.terminate();
    };
  }, [initial]);
  useEffect(() => {
    map.current?.setPlan(plan);
  }, [plan, initial]);
  function directions() {
    clear();
    if (!a || !b || a.key === b.key) {
      setMessage("Choose two different rooms from the campus directory.");
      return;
    }
    const filters = loadCampusFilters();
    const request: CentralRequest = {
      from: a.key,
      to: b.key,
      mode,
      closed: [
        ...loadExcludedStairs(CAMPUS_SOURCE.modelSha256).map(String),
        ...closedCampusLinks(filters),
      ],
      avoidSills: filters.avoidSills,
      measured: mode === "walk" && filters.measured === true,
    };
    const job = new Worker(new URL("route.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.current = job;
    setRouting(true);
    const finish = () => {
      job.terminate();
      worker.current = undefined;
      setRouting(false);
    };
    job.addEventListener("error", () => {
      if (worker.current === job) {
        finish();
        setMessage("Directions could not load. Try again or open the 2D map.");
      }
    });
    job.addEventListener(
      "message",
      ({ data }: MessageEvent<CentralResponse>) => {
        if (worker.current !== job) return;
        finish();
        if ("error" in data) {
          setMessage(data.error);
          return;
        }
        const path = data.path;
        setRoute(path);
        changeFloor(floorOf(path.nodes[0].levelId));
        map.current?.setRoute(path);
        setMessage(campusFilterNote(mode, filters) ?? "");
        if (window.innerWidth <= 760) setOpen(false);
      },
    );
    job.postMessage(request);
  }
  const tripFloors = route
    ? [...new Set(route.nodes.map((n) => floorOf(n.levelId)))]
    : [];
  const distance = route ? route.metres.toFixed(1) + " m" : "";
  const example = () => {
    clear();
    setFrom("08-155");
    setTo("10-1060");
    setMode("walk");
  };
  function status() {
    if (state === "outline") return "Opening campus…";
    if (state === "loading") return "Preparing " + floorTitle(floor) + "…";
    if (route && !tripFloors.includes(floor))
      return "Route on " + tripFloors.map((f) => floorTitle(f)).join(", ");
    if (route) return floorTitle(floor) + " · Verify access on site";
    return (
      <>
        {floorTitle(floor)}
        <span className="scene-hint"> · Zoom in to explore rooms</span>
      </>
    );
  }
  return (
    <main className="scene-page">
      <header>
        <Link to="/" aria-label="Workspaces">
          <ArrowLeft size={19} />
          <span>Workspaces</span>
        </Link>
        <h1>UNBC campus</h1>
        <nav aria-label="Map view">
          <Link to={atlas}>2D map</Link>
          <Link
            aria-current={plan ? "page" : undefined}
            to={"/projects/campus/plan" + search}
          >
            Simple 2D
          </Link>
          <Link
            aria-current={plan ? undefined : "page"}
            to={"/projects/campus/3d" + search}
          >
            3D map
          </Link>
        </nav>
      </header>
      <div className="scene-body">
        <aside className={open ? "scene-panel expanded" : "scene-panel"}>
          <button
            className="scene-panel-toggle"
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
          >
            <Route size={18} />{" "}
            {route ? from + " to " + to + " · " + distance : "Directions"}
            {open ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
          </button>
          {open && (
            <div className="scene-content">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  directions();
                }}
              >
                <div className="scene-fields">
                  <label>
                    From
                    <input
                      list="public-room-list"
                      placeholder="Starting room"
                      autoComplete="off"
                      value={from}
                      onChange={(e) => {
                        clear();
                        setFrom(e.target.value);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    aria-label="Swap rooms"
                    onClick={() => {
                      clear();
                      setFrom(to);
                      setTo(from);
                    }}
                  >
                    <ArrowRightLeft size={16} />
                  </button>
                  <label>
                    To
                    <input
                      list="public-room-list"
                      placeholder="Destination room"
                      autoComplete="off"
                      value={to}
                      onChange={(e) => {
                        clear();
                        setTo(e.target.value);
                      }}
                    />
                  </label>
                </div>
                <datalist id="public-room-list">
                  {places.map((p) => (
                    <option value={p.label} key={p.key} />
                  ))}
                </datalist>
                <label>
                  Route profile
                  <select
                    value={mode}
                    onChange={(e) => {
                      clear();
                      setMode(e.target.value as CampusProfile);
                    }}
                  >
                    <option value="walk">Walking</option>
                    <option value="nosteps">Avoid steps</option>
                    <option value="strict">Step and clearance checks</option>
                  </select>
                </label>
                <button type="submit" disabled={routing}>
                  {routing ? "Finding route…" : "Get directions"}
                </button>
              </form>
              {message && <p role="status">{message}</p>}
              {route ? (
                <div className="scene-result">
                  <div>
                    <strong>{distance}</strong>
                    <button
                      aria-label="Clear directions"
                      type="button"
                      onClick={clear}
                    >
                      <X size={17} />
                    </button>
                  </div>
                  {tripFloors.length > 1 && (
                    <div className="scene-trip">
                      {tripFloors.map((f) => (
                        <button
                          type="button"
                          key={f}
                          aria-pressed={floor === f}
                          onClick={() => changeFloor(f)}
                        >
                          {floorTitle(f)}
                        </button>
                      ))}
                    </div>
                  )}
                  <Link to={atlas}>Step-by-step directions in 2D →</Link>
                  <p>
                    Verify access on site. A step-free route is not guaranteed.
                  </p>
                  {route.changes.map((c, i) => (
                    <p key={i}>
                      {c.name} · {c.kind} to {floorTitle(floorOf(c.to))}
                    </p>
                  ))}
                  {route.warnings.map((w) => (
                    <p key={w}>{w}</p>
                  ))}
                </div>
              ) : (
                <button
                  type="button"
                  className="scene-example"
                  onClick={example}
                >
                  Try 08-155 to 10-1060
                </button>
              )}
            </div>
          )}
        </aside>
        <section className="scene-map" aria-label="Campus model">
          <div
            ref={host}
            className="scene-viewport"
            data-floor={floor}
            data-status={state}
          />
          <div className="scene-top">
            <button type="button" onClick={() => map.current?.fit()}>
              <Focus size={16} /> Fit campus
            </button>
            {scene.floors[floor].steps && (
              <select
                aria-label="Theatre display"
                value={steps ? "steps" : "solid"}
                onChange={(e) => {
                  const value = e.target.value === "steps";
                  setSteps(value);
                  map.current?.setSteps(value);
                }}
              >
                <option value="solid">Solid rooms</option>
                <option value="steps">Theatre steps</option>
              </select>
            )}
          </div>
          <div className="scene-rail">
            <div role="group" aria-label="Floor">
              {floors.map((f) => (
                <button
                  type="button"
                  key={f}
                  aria-pressed={floor === f}
                  aria-label={floorTitle(f)}
                  title={floorTitle(f)}
                  onClick={() => changeFloor(f)}
                >
                  {f}
                </button>
              ))}
            </div>
            <div role="group" aria-label="Camera">
              <button
                type="button"
                aria-label="Zoom in"
                title="Zoom in"
                onClick={() => map.current?.zoom(1.75)}
              >
                <Plus size={18} />
              </button>
              <button
                type="button"
                aria-label="Zoom out"
                title="Zoom out"
                onClick={() => map.current?.zoom(1 / 1.75)}
              >
                <Minus size={18} />
              </button>
              {!plan && (
                <>
                  <button
                    type="button"
                    aria-label="Tilt up"
                    title="Tilt up"
                    onClick={() => map.current?.tilt(0.2)}
                  >
                    <ChevronUp size={18} />
                  </button>
                  <button
                    type="button"
                    aria-label="Tilt down"
                    title="Tilt down"
                    onClick={() => map.current?.tilt(-0.2)}
                  >
                    <ChevronDown size={18} />
                  </button>
                </>
              )}
            </div>
          </div>
          <details className="scene-key">
            <summary>Map key</summary>
            <div>
              <div>
                <i style={{ background: scene.pathwayColor }} />
                Walking area
              </div>
              {Object.entries(scene.colors).map(([name, color]) => (
                <div key={name}>
                  <i style={{ background: color }} />
                  {name === "retail" ? "Retail" : "Dining"}
                </div>
              ))}
              <p>
                Numbers on shared pathways mark locations. Raised colours show
                room use. Open fronts can still be passable. Tap ↑↓ for an
                elevator name. Check service at amber markers and verify access
                on site.
              </p>
            </div>
          </details>
          {state === "failed" || state === "unavailable" ? (
            <div className="scene-error" role="alert">
              {state === "failed" ? (
                <>
                  Could not open this drawing.{" "}
                  <button type="button" onClick={() => map.current?.retry()}>
                    Retry
                  </button>
                </>
              ) : (
                "3D requires WebGL."
              )}{" "}
              <Link to={atlas}>Open the 2D map</Link>
            </div>
          ) : (
            <div className="scene-status" role="status">
              {status()}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
