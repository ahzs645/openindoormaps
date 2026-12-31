import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Link, useHref, useLocation } from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Focus,
  Minus,
  Plus,
  Route,
} from "lucide-react";
import {
  campusViewerHash,
  type CampusFloor,
} from "../indoor-project/campus-link";
import { BuildingFloorSelector } from "../components/map/building-floor-selector";
import { MapSectionLayout } from "../components/map/map-section-layout";
import {
  DiscoveryContent,
  type UIMode,
} from "../components/discovery-panel/discovery-content";
import type { VenueRouting } from "../components/discovery-panel/navigation-view";
import type { POI } from "../types/poi";
import useFloorStore from "../stores/floor-store";
import {
  createCampusView,
  type CampusView,
  type SceneStatus,
} from "./scene-view";
import { floorOf } from "./scene-data";
import {
  campus,
  campusDirections,
  example,
  floorAt,
  floors,
  floorTitle,
  geocoder,
  homeCategories,
  levelOf,
  pickRoom,
  destination,
  profiles,
  profileOf,
  stacks,
} from "./venue";
import scene from "./scene/scene.json";
import places from "./scene/places.json";
import "./scene.css";

type Trip = Awaited<ReturnType<typeof campusDirections>>;
type Sheet = { state: "half" | "full" | "collapsed" };
function readLink(search: string) {
  const params = new URLSearchParams(
    campusViewerHash(search) === null ? "" : search,
  );
  const from = destination(params.get("from")),
    to = destination(params.get("to")),
    place = destination(params.get("place"));
  const start = place ?? from ?? to;
  return {
    from,
    to,
    place,
    profile: profileOf(params.get("profile")),
    floor: start
      ? floorAt(start.floor!)
      : (floors.find((f) => f === params.get("floor")) ?? "1"),
  };
}

export default function CampusScenePage() {
  const { search, pathname } = useLocation();
  const plan = pathname.endsWith("/plan");
  const [initial] = useState(() => readLink(search));
  const [floor, setFloor] = useState(initial.floor);
  const [profile, setProfile] = useState(initial.profile);
  const [mode, setMode] = useState<UIMode>(() => {
    if (initial.place) return "detail";
    return initial.from || initial.to ? "navigation" : "discovery";
  });
  const [selected, setSelected] = useState(initial.place);
  const [draft, setDraft] = useState({ from: initial.from, to: initial.to });
  const [navigationKey, setNavigationKey] = useState(0);
  const [category, setCategory] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet>({
    state: mode === "discovery" ? "collapsed" : "half",
  });
  const [preview, setPreview] = useState(false);
  const [steps, setSteps] = useState(false);
  const [state, setState] = useState<SceneStatus>("outline");
  const [trip, setTrip] = useState<Trip>();
  const host = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<CampusView>();
  const sheetHeight = useRef(0);
  const frameMap = useCallback((height: number) => {
    sheetHeight.current = height;
    map.current?.setSheetHeight(height);
  }, []);
  const pick = useRef<(n: string) => void>(() => {});
  const qs = new URLSearchParams({ profile });
  if (mode === "navigation") {
    if (draft.from) qs.set("from", places[draft.from.id].key);
    if (draft.to) qs.set("to", places[draft.to.id].key);
  } else if (selected) qs.set("place", places[selected.id].key);
  if (qs.size === 1) qs.set("floor", floor);
  const suffix = "?" + qs.toString();
  const atlas = "/projects/campus" + suffix;
  const shareUrl = new URL(
    useHref({
      pathname,
      search:
        mode === "discovery" && floor === "1" && profile === "walk"
          ? ""
          : suffix,
    }),
    globalThis.location.href,
  ).href;
  useEffect(() => {
    // Keep a plain reload/bookmark equivalent to opening the Share link.
    if (shareUrl !== globalThis.location.href)
      globalThis.history.replaceState(globalThis.history.state, "", shareUrl);
  }, [shareUrl]);
  const changeFloor = useCallback(
    (value: CampusFloor, buildingId?: string, force = false) => {
      const level = levelOf(value);
      const store = useFloorStore.getState();
      const id = buildingId ?? store.currentBuildingId;
      const stack = stacks.find(
        (s) => s.id === id && s.floors.some((f) => f.level === level),
      );
      store.setCurrentBuildingId(stack?.id ?? "all");
      store.setCurrentFloor(level);
      setFloor(value);
      if (force || value !== host.current?.dataset.floor)
        map.current?.setFloor(value);
    },
    [],
  );
  function clear() {
    setTrip(undefined);
    map.current?.setRoute(undefined);
  }
  function discover(group: string | null = null) {
    clear();
    setCategory(group);
    setMode("discovery");
    setSelected(null);
    setDraft({ from: null, to: null });
    setSheet({ state: group ? "half" : "collapsed" });
  }
  function select(p: POI) {
    clear();
    setSelected(p);
    setMode("detail");
    setSheet({ state: "half" });
    changeFloor(floorAt(p.floor!), p.buildingId);
    map.current?.focusPlace(places[p.id].number, p.coordinates);
  }
  function directions() {
    setDraft({ from: null, to: selected });
    setMode("navigation");
    setSheet({ state: "half" });
  }
  pick.current = (n) => {
    const point = pickRoom(n, floor);
    if (!point) return;
    if (mode !== "navigation") {
      select(point);
      return;
    }
    clear();
    setDraft(
      draft.to && !draft.from
        ? { from: point, to: draft.to }
        : { from: draft.from, to: point },
    );
    setNavigationKey((k) => k + 1);
    setSheet({ state: "half" });
  };
  useLayoutEffect(() => {
    const store = useFloorStore.getState();
    store.setCurrentFloor(levelOf(initial.floor));
    store.setCurrentBuildingId(initial.place?.buildingId ?? "all");
    return () => {
      store.setCurrentFloor(0);
      store.setCurrentBuildingId(null);
    };
  }, [initial]);
  useEffect(() => {
    try {
      const view = createCampusView(
        host.current!,
        initial.floor,
        setState,
        (n) => pick.current(n),
        (id) => {
          const stack = stacks.find((s) => s.id === id);
          if (!stack) return;
          const level = useFloorStore.getState().currentFloor;
          changeFloor(
            floorAt(
              stack.floors.some((f) => f.level === level)
                ? level
                : stack.defaultFloor,
            ),
            id,
          );
        },
      );
      map.current = view;
      view.setSheetHeight(sheetHeight.current);
      if (initial.place)
        view.focusPlace(
          places[initial.place.id].number,
          initial.place.coordinates,
        );
      else if (initial.floor !== "1") view.setFloor(initial.floor);
    } catch {
      setState("unavailable");
    }
    return () => {
      map.current?.dispose();
      map.current = undefined;
    };
  }, [initial, changeFloor]);
  useEffect(() => {
    map.current?.setPlan(plan);
  }, [plan]);
  const focusStep = useCallback(
    (index: number | null) => {
      const step = index === null ? undefined : trip?.instructions[index];
      if (step) changeFloor(floorOf(step.levelId), step.building);
      map.current?.focusStep(step);
    },
    [trip, changeFloor],
  );
  const onDraft = useCallback(
    (from: POI | null, to: POI | null) => setDraft({ from, to }),
    [],
  );
  const venue: VenueRouting = {
    profile,
    profiles,
    onProfile: (value) => setProfile(profileOf(value)),
    example,
    shareUrl,
    portalHost: container.current,
    focusStep,
    onDraft,
    onEdit: () => setSheet({ state: "half" }),
    clear,
    async calculate(from, to, value, signal) {
      const answer = await campusDirections(
        from.id,
        to.id,
        profileOf(value),
        signal,
      );
      signal.throwIfAborted();
      setTrip(answer);
      changeFloor(floorOf(answer.path.nodes[0].levelId), from.buildingId);
      map.current?.setRoute(answer.path);
      setSheet({ state: "half" });
      return answer;
    },
  };
  function overview() {
    useFloorStore.getState().setCurrentBuildingId("all");
    map.current?.fit();
  }
  const sidebar = (
    <DiscoveryContent
      mode={mode}
      selectedPOI={mode === "navigation" ? draft.to : selected}
      navigationKey={navigationKey}
      hospitalStyle
      routePreview={preview}
      indoorGeocoder={geocoder}
      floorNames={campus.mapConfig.floorNames}
      onSelectPOI={select}
      onSelectCategory={discover}
      shareUrl={shareUrl}
      handleDirectionsClick={directions}
      handleBackClick={() => {
        if (mode === "navigation" && selected) select(selected);
        else discover();
      }}
      discovery={{
        location: campus,
        homeCategories,
        initialCategory: category,
        placeholder: "Search UNBC campus",
        onExpand: () => setSheet({ state: "half" }),
        actions: (
          <button
            type="button"
            onClick={directions}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#00629d] text-sm font-semibold text-white hover:bg-[#004c81]"
          >
            <Route size={17} /> Directions
          </button>
        ),
      }}
      navigation={{
        initialDeparturePOI: draft.from,
        indoorDirections: null,
        venue,
        onPresentationChange: setPreview,
        floorStacks: stacks,
      }}
    />
  );
  const levels = trip
    ? [...new Set(trip.path.nodes.map((n) => floorOf(n.levelId)))]
    : [];
  function status() {
    if (state === "outline") return "Opening campus…";
    if (state === "loading")
      return "Preparing " + floorTitle(levelOf(floor)) + "…";
    if (trip && !levels.includes(floor))
      return "Route on " + levels.map((f) => floorTitle(levelOf(f))).join(", ");
    return <span className="scene-hint">Zoom in to explore rooms</span>;
  }
  return (
    <main
      className="h-dvh"
      style={{ overflow: "clip" }}
      aria-label="UNBC campus"
    >
      <MapSectionLayout
        compactOverlay
        desktopPanelPlacement="overlay"
        desktopSidebarWidth={360}
        showDesktopSidebar
        onToggleDesktopSidebar={() => {}}
        routePreview={preview}
        sidebar={sidebar}
        sheetRequest={sheet}
        onSheetHeightChange={frameMap}
      >
        <div className="scene-map" ref={container}>
          <div
            ref={host}
            className="scene-viewport"
            data-floor={floor}
            data-status={state}
          />
          <div className={preview ? "hidden md:contents" : "contents"}>
            <nav aria-label="Map view" className="scene-switch">
              <Link to="/" aria-label="Workspaces" title="Workspaces">
                <ArrowLeft size={17} />
              </Link>
              <Link to={atlas}>2D map</Link>
              <Link
                aria-current={plan ? "page" : undefined}
                to={"/projects/campus/plan" + suffix}
              >
                Simple 2D
              </Link>
              <Link
                aria-current={plan ? undefined : "page"}
                to={"/projects/campus/3d" + suffix}
              >
                3D map
              </Link>
            </nav>
            <div className="scene-level">
              <BuildingFloorSelector
                stacks={stacks}
                onOverview={overview}
                onLevelChange={(level) => {
                  if (mode === "detail") discover();
                  changeFloor(floorAt(level), undefined, true);
                }}
                onBuildingChange={(stack) => {
                  if (mode === "detail") discover();
                  changeFloor(floorAt(stack.defaultFloor), stack.id);
                  if (stack.id === "all") overview();
                  else map.current?.focusBuilding(stack.id);
                }}
              />
            </div>
            <div className="scene-camera" role="group" aria-label="Camera">
              <button
                aria-label="Fit campus"
                title="Fit campus"
                onClick={overview}
              >
                <Focus size={18} />
              </button>
              <button
                aria-label="Zoom in"
                title="Zoom in"
                onClick={() => map.current?.zoom(1.75)}
              >
                <Plus size={18} />
              </button>
              <button
                aria-label="Zoom out"
                title="Zoom out"
                onClick={() => map.current?.zoom(1 / 1.75)}
              >
                <Minus size={18} />
              </button>
              {!plan && (
                <>
                  <button
                    aria-label="Tilt up"
                    title="Tilt up"
                    onClick={() => map.current?.tilt(0.2)}
                  >
                    <ChevronUp size={18} />
                  </button>
                  <button
                    aria-label="Tilt down"
                    title="Tilt down"
                    onClick={() => map.current?.tilt(-0.2)}
                  >
                    <ChevronDown size={18} />
                  </button>
                </>
              )}
            </div>
            <div className="scene-options">
              <details className="scene-key">
                <summary>Map key</summary>
                <div>
                  <div>
                    <i style={{ background: scene.pathwayColor }} /> Walking
                    area
                  </div>
                  {Object.entries(scene.colors).map(([name, color]) => (
                    <div key={name}>
                      <i style={{ background: color }} />
                      {name === "retail" ? "Retail" : "Dining"}
                    </div>
                  ))}
                  <p>
                    Numbers on shared pathways mark locations. Raised colours
                    show room use. Open fronts can still be passable. Tap{" "}
                    <ArrowUpDown
                      className="inline"
                      size={13}
                      role="img"
                      aria-label="the up and down arrows"
                    />{" "}
                    for an elevator name. Check service at amber markers.
                  </p>
                </div>
              </details>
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
          </div>
          {state === "failed" || state === "unavailable" ? (
            <div className="scene-message" role="alert">
              {state === "failed" ? (
                <>
                  Could not open this drawing.{" "}
                  <button onClick={() => map.current?.retry()}>Retry</button>
                </>
              ) : (
                "This view requires WebGL."
              )}{" "}
              <Link to={atlas}>Open the 2D map</Link>
            </div>
          ) : (
            <div role="status" className="scene-status">
              {status()}
            </div>
          )}
        </div>
      </MapSectionLayout>
    </main>
  );
}
