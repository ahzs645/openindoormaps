import {
  loadVisitor3dFloor,
  type VisitorDrawingView,
} from "~/indoor-project/visitor-3d-floor";
import {
  decodeVisitorDetails,
  type VisitorDetails,
} from "../indoor-project/visitor-3d-details";
import {
  selectTrip,
  type PausedTrip,
} from "../indoor-project/campus-selection";
import { RouteOverlay } from "../indoor-project/campus-route-overlay";
import { blankStyles } from "../indoor-project/campus-basemap";
import { campusAccessReminder } from "../indoor-project/campus-filters";
import {
  useCampusOptions,
  CampusNetworkPicker,
} from "../indoor-project/campus-options";
import {
  matchesCampusSource,
  campusProjectLink,
  campusFloorChoices,
  campusFloorForLevels,
  campusScopeDetail,
} from "../indoor-project/campus-link";
import {
  centralEndpoint,
  centralProfileFromSearch,
  centralStepInstructions,
  routeCentral,
} from "../indoor-project/central-routing";
import { CampusReference } from "../indoor-project/campus-reference";
import { CampusUpperHall } from "../indoor-project/campus-upper-hall";
import { CampusGuides } from "../indoor-project/campus-guides";
import {
  campusFocusTargets,
  campusReference,
  campusVisitorRecords,
  type CampusArrival,
} from "../indoor-project/campus-hallways";
import { useStairExclusions } from "../indoor-project/stair-exclusions";
import { campusHostPath } from "../indoor-project/campus-host-link";
import { isHorizontalCirculationAnnotation } from "~/indoor-project/horizontal-circulation-annotations";
import { ProgressiveOverviewLayer as OverviewLayers } from "~/indoor-project/progressive-overview-layer";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { LngLatBounds } from "maplibre-gl";
import {
  MapCanvas,
  MapControls,
  MapProvider,
  useMap,
} from "~/components/map/map";
import { mapReady } from "~/components/map/map-ready";
import {
  ProgressiveVisitorClient,
  type VisitorOfflineProgress,
} from "~/indoor-project/progressive-visitor-client";
import { VisitorRenderStatus } from "~/indoor-project/visitor-render-status";
import {
  loadPublishedVisitorPlan,
  publishedVisitorPlanReceipt,
  type PublishedVisitorPlan,
} from "~/indoor-project/published-visitor-plan";
import { isVisitorHallway } from "~/indoor-project/place-discovery";
import { HospitalInstructionIcon } from "~/components/discovery-panel/hospital-route-preview";
import {
  progressiveInstructionPreview,
  progressivePlaceContext,
  progressivePlaceLabel,
  progressivePlaceScope,
  progressivePlaceSearchMatches,
  showRouteHeights,
} from "./progressive-instruction-preview";
import { PublishedVisitorPlanLayer } from "~/indoor-project/published-visitor-plan-layer";
import { emptyPreparedFloorSources } from "~/indoor-project/prepared-layer-lifetime";
import { prepareVisitorOfflineShell } from "~/indoor-project/visitor-offline-shell-client";
import {
  heavyWorkerSchedule,
  heavyWorkerName,
  trackedHeavyWorker,
  floorPreparationReady,
  routeRequestReady,
  scheduleRouteWarmup,
} from "~/indoor-project/heavy-worker-schedule";
import {
  ProgressiveRouteClient,
  preparationTakenOver,
} from "~/indoor-project/progressive-route-client";
import { projectRouteLinkUrl } from "~/indoor-project/route-link";
import { routeSearch } from "~/utils/deep-link";
import {
  sameRoutePlace,
  visitorEndpointUnavailableReason,
  visitorRouteFailureMessage,
} from "~/indoor-project/visitor-route-state";
import { PreparedProjectMapLayers } from "~/indoor-project/map-layers";
import { NativeExploreLayer } from "~/indoor-project/native-explore-layer";
import { registerVerifiedPreparedDisplay } from "~/indoor-project/floor-display-worker-bridge";
import { DEFAULT_LABEL_SETTINGS } from "~/indoor-project/label-settings";
import {
  loadBuildingOverview,
  saveBuildingOverview,
} from "~/indoor-project/building-overview";
import { ROOM_DETAIL_START } from "~/indoor-project/zoom-presentation";
import { visitorPlanWanted } from "./progressive-visitor-plan-demand";
import { geographicPoint, type ProjectRoute } from "~/indoor-project/routing";
import type { IndoorDataset } from "~/indoor-project/contract";
import type {
  ProgressiveOverview,
  ProgressiveShell,
} from "~/indoor-project/progressive-delivery";
import type { ProgressiveRouteSummary } from "~/indoor-project/progressive-route-summary";
import type { ProjectStep } from "~/indoor-project/navigation-steps";
import "./indoor-project.css";
import "./progressive-visitor.css";

const streetStyles = {
  light: "https://tiles.openfreemap.org/styles/bright",
  dark: "https://tiles.openfreemap.org/styles/bright",
};
const noop = () => {};
type PlanState = {
  scopeKey: string;
  status: "loading" | "ready" | "missing" | "error";
  plan?: PublishedVisitorPlan;
  error?: string;
};
const isAbort = (error: unknown) =>
  error instanceof DOMException && error.name === "AbortError";
const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
function waitForWorkerSlot(ready: () => boolean, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    let stop = noop;
    const abort = () => {
      stop();
      reject(
        signal.reason ??
          new DOMException("Map operation cancelled.", "AbortError"),
      );
    };
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener("abort", abort, { once: true });
    stop = heavyWorkerSchedule.when(ready, () => {
      signal.removeEventListener("abort", abort);
      resolve();
    });
  });
}
type VisitorFocus =
  | { point: [number, number]; kind: "place" | "instruction" }
  | { scope: string; routeBounds: LngLatBounds };

function Camera({
  overview,
  scopeKey,
  three,
  onZoom,
  focus,
  fitVersion,
}: {
  overview: ProgressiveOverview;
  scopeKey: string;
  three: boolean;
  onZoom: (zoom: number) => void;
  focus?: VisitorFocus;
  fitVersion: number;
}) {
  const { map, isLoaded } = useMap();
  useEffect(() => {
    if (!mapReady(map, isLoaded)) return;
    const bounds = new LngLatBounds();
    const extend = (coordinates: unknown) => {
      if (!Array.isArray(coordinates)) return;
      if (
        typeof coordinates[0] === "number" &&
        typeof coordinates[1] === "number"
      )
        bounds.extend(coordinates as [number, number]);
      else for (const part of coordinates) extend(part);
    };
    for (const f of overview.geometry.features)
      if ("coordinates" in f.geometry) extend(f.geometry.coordinates);
    if (!bounds.isEmpty())
      map.fitBounds(bounds, { padding: 40, maxZoom: 17.4, duration: 0 });
    const changed = () => onZoom(map.getZoom());
    map.on("zoomend", changed);
    changed();
    return () => {
      map.off("zoomend", changed);
    };
    // A decoded detail asset does not move the camera back to overview zoom.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, isLoaded, scopeKey, onZoom, fitVersion]);
  useEffect(() => {
    if (mapReady(map, isLoaded))
      map.easeTo({ pitch: three ? 55 : 0, duration: 300 });
  }, [map, isLoaded, three]);
  useEffect(() => {
    if (!mapReady(map, isLoaded) || !focus) return;
    if ("point" in focus) {
      // Keep a searched place clear of the controls on a phone. A boarding
      // instruction needs the actual zoom centre so zooming into a short
      // flight in either direction keeps the opposite landing in view.
      const width = map.getCanvas().clientWidth;
      const dx =
        focus.kind === "place" && width < 600 ? -Math.min(36, width * 0.12) : 0;
      map.easeTo({
        center: focus.point,
        zoom: 20,
        duration: 300,
        offset: [dx, 0],
      });
    } else if (focus.scope === scopeKey) {
      const canvas = map.getCanvas();
      const padding = Math.min(
        64,
        Math.min(canvas.clientWidth, canvas.clientHeight) * 0.15,
      );
      map.fitBounds(focus.routeBounds, {
        padding,
        maxZoom: 19.5,
        duration: 300,
      });
    }
  }, [map, isLoaded, focus, scopeKey]);
  return null;
}
function DetailedLayers({
  central,
  shell,
  current,
  relative,
  three,
  theatreSteps,
  drawing,
  onTheatresAvailable,
  selected,
  onPick,
}: {
  central: boolean;
  shell: ProgressiveShell;
  current: VisitorDrawingView;
  relative: boolean;
  three: boolean;
  theatreSteps: boolean;
  drawing?: VisitorDetails;
  onTheatresAvailable: (visible: boolean) => void;
  selected: string;
  onPick: (key: string) => void;
}) {
  const basemapVisibility = useRef(new Map<string, string>());
  const { map } = useMap();
  useEffect(
    () => () => {
      if (map?.getStyle())
        emptyPreparedFloorSources(map, {
          type: "FeatureCollection",
          features: [],
        });
    },
    [map],
  );
  const display = current.display;
  const prepared = display?.preparedFloor ?? current.compact!.floor;
  const nativeDisplay =
    shell.display.nativeIndoorEnvelopes ||
    (display?.nativeFaces.regions.length ?? 0) > 0;
  const data = useMemo<IndoorDataset>(
    () => ({
      format: "reviter-indoor",
      version: 1,
      generator: "reviter/indoor-pipeline-1",
      source: shell.source,
      alignment: shell.alignment,
      floors: shell.floors,
      nativeLevels: shell.nativeLevels,
      records: prepared.presentation.display.records,
      nodes: current.context?.rampNodes ?? [],
      edges: current.context?.rampEdges ?? [],
      rampDisplay: current.context?.rampDisplay,
      walls: [],
      issues: [],
      report: shell.report,
      // This short-lived object belongs only to the display layer. Routing
      // continues to use the original, separately verified route data.
      ...(drawing && three && !relative
        ? {
            walkingSupport: drawing.walkingSupport,
            stairDisplay: {
              generator: "reviter/native-stair-display-1" as const,
              version: 1 as const,
              sourceModelSha256: shell.source.modelSha256,
              flights: [],
              sourceFlights: drawing.seating,
            },
            doors: drawing.doors,
          }
        : {}),
    }),
    [shell, prepared, current.context, drawing, three, relative],
  );
  const context = useMemo(
    () => ({
      ...shell.display,
      ...current.context!,
      compact: current.compact,
      central,
      visitorLabels: three
        ? prepared.presentation.display.labels
        : current.context!.visitorLabels,
    }),
    [shell.display, current.context, current.compact, prepared, three, central],
  );
  useMemo(
    () =>
      display &&
      registerVerifiedPreparedDisplay(
        display.preparedFloor,
        display.nativeFaces,
        current.overview,
      ),
    [display, current.overview],
  );
  const ready = useCallback(() => {}, []);
  const pick = useCallback(
    (_: "area" | "edge", key: string) => onPick(key),
    [onPick],
  );
  const nativeFloorLevels = useMemo(
    () => (!three && nativeDisplay ? current.scope.levelIds : []),
    [three, nativeDisplay, current.scope.levelIds],
  );
  return (
    <>
      <PreparedProjectMapLayers
        prepared={prepared}
        visitorContext={context}
        basemapVisibility={basemapVisibility}
        data={data}
        levelIds={current.scope.levelIds}
        building={current.scope.building}
        nativeFloorLevels={nativeFloorLevels}
        circulationOnly={false}
        network={false}
        roomThree={three}
        showTheatreSteps={theatreSteps}
        onTheatresAvailable={onTheatresAvailable}
        relativeHeights={relative}
        showPillars
        showPassThroughPlaces={false}
        showVestibuleDoors={false}
        showStructures={false}
        simplifyGeometry={false}
        labelSettings={DEFAULT_LABEL_SETTINGS}
        review={false}
        route={null}
        selected={selected}
        onPick={pick}
        onFitReady={ready}
      />
      {!three && nativeDisplay && display && (
        <NativeExploreLayer
          central={central}
          visitorOnly
          data={data}
          levelIds={current.scope.levelIds}
          building={current.scope.building}
          selected={selected}
          onPick={onPick}
          usePreparedDisplay
          preparedDisplay={display.nativeFaces}
        />
      )}
    </>
  );
}

type VisitorPlace = ProgressiveShell["records"][number];
function supportsCampus(client: ProgressiveVisitorClient | undefined) {
  return (
    matchesCampusSource(client?.shell.source) &&
    matchesCampusSource(client?.manifest.provenance.source)
  );
}
function campusEndpoint(
  place: VisitorPlace | undefined,
): place is VisitorPlace {
  return (
    !!place &&
    !visitorEndpointUnavailableReason(place, "pathway") &&
    centralEndpoint(place)
  );
}

function DoorChoice({
  place,
  options,
  onPick,
  onCancel,
}: {
  place: string;
  options: CampusArrival[];
  onPick: (item: CampusArrival) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={onCancel}
      aria-labelledby="arrival-title"
      aria-describedby="arrival-info"
      className="visitor-place-card"
      style={{
        margin: "auto",
        width: "min(320px, calc(100% - 32px))",
        padding: 18,
        color: "inherit",
        boxShadow: "0 8px 30px #132c4033",
      }}
    >
      <p id="arrival-title">
        <strong>View a door for {place}</strong>
      </p>
      <p id="arrival-info">
        Choose a door to see its hallway approach. Directions select a door
        separately.
      </p>
      <div className="visitor-search">
        {options.map((item) => (
          <button
            type="button"
            className="visitor-endpoint-focus"
            key={item.door}
            onClick={() => onPick(item)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
    </dialog>
  );
}

export default function ProgressiveVisitorPage() {
  const [params] = useSearchParams();
  const configuredMap = !!params.get("manifest");
  const [url, setUrl] = useState(params.get("manifest") ?? "");
  const [client, setClient] = useState<ProgressiveVisitorClient>();
  const [current, setCurrent] = useState<VisitorDrawingView>();
  const [scopeId, setScopeId] = useState("");
  const [zoom, setZoom] = useState(17);
  const [fitVersion, setFitVersion] = useState(0);
  const [requestedDetailScope, setRequestedDetailScope] = useState("");
  // The floor the visitor asked to be shown (route focus, located place or
  // chosen floor). Its checked 2D plan loads without waiting for a zoom.
  const [shownScope, setShownScope] = useState("");
  const [locked, setLocked] = useState(loadBuildingOverview);
  const [mode, setMode] = useState(() =>
    params.get("view") === "3d" ? "3d" : "2d",
  );
  const [theatreSteps, setTheatreSteps] = useState(
    () => params.get("theatres") !== "solid",
  );
  const [theatresAvailable, setTheatresAvailable] = useState(false);
  const [drawing, setDrawing] = useState<VisitorDetails>();
  const [drawingError, setDrawingError] = useState(false);
  const wantsDrawing = mode === "3d" && !locked;
  useEffect(() => {
    const hash = import.meta.env.VITE_VISITOR_3D_SHA256 as string | undefined;
    if (
      !hash ||
      !/^[a-f0-9]{64}$/.test(hash) ||
      !client ||
      !wantsDrawing ||
      client.offlineOnly ||
      drawing?.revisionSha256 === client.manifest.revisionSha256
    )
      return;
    const controller = new AbortController();
    setDrawingError(false);
    void (async () => {
      const response = await fetch(
        import.meta.env.BASE_URL + "data/visitor-3d/" + hash + ".json",
        {
          signal: controller.signal,
          mode: "same-origin",
        },
      );
      if (!response.ok) throw new Error("Missing visitor drawing");
      const checked = await decodeVisitorDetails(
        new Uint8Array(await response.arrayBuffer()),
        hash,
        client.manifest,
      );
      if (!controller.signal.aborted) setDrawing(checked);
    })().catch(() => {
      if (!controller.signal.aborted) setDrawingError(true);
    });
    return () => controller.abort();
  }, [client, wantsDrawing, drawing]);
  const [planState, setPlanState] = useState<PlanState>();
  const [planRetry, setPlanRetry] = useState(0);
  const [mapChoices, setMapChoices] = useState<string[]>([]);
  const [mapNotice, setMapNotice] = useState("");
  const [street, setStreet] = useState(false);
  const [error, setError] = useState("");
  const [scopeFailure, setScopeFailure] = useState<{
    scopeKey: string;
    detail: boolean;
    message: string;
  }>();
  const [scopeRetry, setScopeRetry] = useState(0);
  const [storageError, setStorageError] = useState("");
  const [loading, setLoading] = useState(false);
  const [offline, setOffline] = useState<VisitorOfflineProgress>();
  const [downloading, setDownloading] = useState(false);
  const offlineController = useRef<AbortController>();
  const openController = useRef<AbortController>();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [focus, setFocus] = useState<VisitorFocus>();
  const [doorChoice, setDoorChoice] = useState<{
    place: VisitorPlace;
    options: CampusArrival[];
  }>();
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const directionsRef = useRef<HTMLDetailsElement>(null);
  const journeyRef = useRef<HTMLDetailsElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const instructionRef = useRef<HTMLElement>(null);
  const startRef = useRef<HTMLSelectElement>(null);
  const endRef = useRef<HTMLSelectElement>(null);
  const [profile, setProfile] = useState<"public" | "accessible">("public");
  const [showGuides, setShowGuides] = useState(
    () => params.get("paths") !== "0",
  );
  const [central, setCentral] = useState(() =>
    centralProfileFromSearch(routeSearch()),
  );
  const compatibleCampus = supportsCampus(client);
  const campus = useCampusOptions(
    compatibleCampus ? client?.shell.source : undefined,
  );
  const useCentral = compatibleCampus && central !== null;
  const [allowOtherRoomTransit, setAllowOtherRoomTransit] = useState(false);
  const [calculating, setCalculating] = useState(false);
  const [route, setRoute] = useState<ProjectRoute | null>(null);
  const [steps, setSteps] = useState<ProjectStep[]>([]);
  const [activeStep, setActiveStep] = useState(0);
  const [routeSummary, setRouteSummary] = useState<
    ProgressiveRouteSummary & { campusWarnings?: string[] }
  >({
    transitPlaces: [],
  });
  const campusWarnings = routeSummary.campusWarnings ?? [];
  const [routeMessage, setRouteMessage] = useState("");
  const routes = useMemo(
    () =>
      new ProgressiveRouteClient(() => {
        const name = heavyWorkerName("progressive-route");
        return trackedHeavyWorker(
          heavyWorkerSchedule,
          name,
          new Worker(
            new URL(
              "../indoor-project/progressive-route.worker.ts",
              import.meta.url,
            ),
            { type: "module", name },
          ),
        );
      }),
    [],
  );
  const routeWaiting = useRef<AbortController>();
  const scopeSequence = useRef(0);
  const mapEpoch = useRef(0);
  const routeEpoch = useRef(0);
  const resetDirections = useCallback(() => {
    if (journeyRef.current) journeyRef.current.open = true;
    routeEpoch.current++;
    routeWaiting.current?.abort();
    routes.cancelPending();
    setCalculating(false);
    setRoute(null);
    setSteps([]);
    setActiveStep(0);
    setRouteSummary({ transitPlaces: [] });
    setRouteMessage("");
    setMapNotice("");
  }, [routes]);
  const load = useCallback(
    async (manifestUrl: string, offlineOnly = false) => {
      mapEpoch.current++;
      resetDirections();
      offlineController.current?.abort();
      setDownloading(false);
      setClient(undefined);
      openController.current?.abort();
      const controller = new AbortController();
      openController.current = controller;
      setLoading(true);
      setError("");
      setScopeFailure(undefined);
      setCurrent(undefined);
      setPlanState(undefined);
      setShownScope("");
      setMapChoices([]);
      setRoute(null);
      setSteps([]);
      setRouteSummary({ transitPlaces: [] });
      setOffline(undefined);
      routes.dispose();
      try {
        const next = await ProgressiveVisitorClient.open(manifestUrl, {
          signal: controller.signal,
          floorWorkerFactory: () => {
            const name = heavyWorkerName("progressive-floor");
            return trackedHeavyWorker(
              heavyWorkerSchedule,
              name,
              new Worker(
                new URL(
                  "../indoor-project/progressive-floor.worker.ts",
                  import.meta.url,
                ),
                { type: "module", name },
              ),
            );
          },
          offline: offlineOnly,
          onStorageError: (error) => setStorageError(message(error)),
        });
        if (controller.signal.aborted) {
          next.close();
          return;
        }
        setClient((old) => {
          old?.close();
          return next;
        });
        const scope = next.manifest.scopes.find(
          (entry) => entry.id === next.manifest.defaultScopeId,
        )!;
        setZoom(17);
        const link = new URLSearchParams(routeSearch());
        const linkedCentral = supportsCampus(next)
          ? centralProfileFromSearch(routeSearch())
          : null;
        setCentral(linkedCentral);
        const linkedRecords = linkedCentral
          ? campusVisitorRecords(next.shell)
          : next.shell.records;
        const unavailable = link.has("central") && linkedCentral === null;
        const endpoint = (name: string) => {
          if (unavailable) return "";
          const key = link.get(name) ?? "";
          const place = linkedRecords.find((record) => record.key === key);
          if (linkedCentral !== null) return campusEndpoint(place) ? key : "";
          return place &&
            (!isHorizontalCirculationAnnotation(next.shell, place) ||
              (name === "from" &&
                place.circulation &&
                !!place.arrivalNodeId)) &&
            !visitorEndpointUnavailableReason(place, "pathway")
            ? key
            : "";
        };
        const linkedStart = endpoint("from");
        const linkedEnd = endpoint("to");
        const initialLevel = linkedRecords.find(
          (record) => record.key === (linkedStart || linkedEnd),
        )?.levelId;
        const opening =
          linkedCentral === null
            ? scope
            : (campusFloorChoices(next.manifest.scopes, initialLevel)
                .preferred ?? scope);
        setScopeId(opening.id);
        if (opening.id === scope.id)
          setCurrent({ scope, overview: next.initialOverview });
        setStart(linkedStart);
        setEnd(linkedEnd);
        setAllowOtherRoomTransit(
          !link.has("central") && link.get("roomTransit") === "1",
        );
        setProfile(
          link.get("profile") === "accessible" || link.get("accessible") === "1"
            ? "accessible"
            : "public",
        );
        if (unavailable)
          setRouteMessage(
            "This map or profile cannot open the campus journey. Choose a supported route preference and select both places again.",
          );
        else if (
          (link.get("from") && !linkedStart) ||
          (link.get("to") && !linkedEnd)
        )
          setRouteMessage(
            "A place in this directions link is unavailable. Choose a start and destination on this map.",
          );
        setSelected("");
        setFocus(undefined);
      } catch (error) {
        if (!isAbort(error)) setError(message(error));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [routes, resetDirections],
  );
  useEffect(() => {
    const initial = params.get("manifest");
    if (initial) void load(initial);
  }, [params, load]);
  useEffect(() => {
    if (!client) return;
    const link = new URLSearchParams(routeSearch());
    if ((link.has("from") || link.has("to")) && directionsRef.current)
      directionsRef.current.open = true;
  }, [client]);
  useEffect(() => {
    if (!client) return;
    const next = new URL(
      projectRouteLinkUrl(
        {
          start,
          end,
          mode: profile,
          allowOtherRoomTransit: !useCentral && allowOtherRoomTransit,
        },
        location.href,
      ),
    );
    const search = new URLSearchParams(routeSearch(next.href));
    search.set("manifest", client.manifestUrl);
    if (useCentral) search.set("central", central);
    else search.delete("central");
    if (next.hash.startsWith("#/"))
      next.hash = `${next.hash.split("?")[0]}?${search}`;
    else next.search = search.toString();
    if (next.href !== location.href)
      history.replaceState(history.state, "", next.href);
  }, [client, start, end, profile, allowOtherRoomTransit, central, useCentral]);
  useEffect(
    () => () => {
      client?.close();
    },
    [client],
  );
  useEffect(
    () => () => {
      mapEpoch.current++;
      routeEpoch.current++;
      routeWaiting.current?.abort();
      openController.current?.abort();
      offlineController.current?.abort();
      routes.dispose();
    },
    [routes],
  );
  const detail = !locked && zoom >= ROOM_DETAIL_START;
  const keyForScope = (id: string) =>
    `${client?.manifest.revisionSha256 ?? ""}:${id}`;
  const scopeKey = keyForScope(scopeId);
  const showScope = (id: string) => setShownScope(keyForScope(id));
  useEffect(() => {
    setMapChoices([]);
    setMapNotice("");
  }, [scopeKey, mode, locked]);
  const floorChoices =
    useCentral && client ? campusFloorChoices(client.manifest.scopes) : null;
  // Fallback after a floor change must follow the same order as the picker.
  // progressivePlaceScope still keeps an explicitly selected compatible view.
  const navigationScopes = floorChoices
    ? [...floorChoices.main, ...floorChoices.other]
    : (client?.manifest.scopes ?? []);
  const selectedScope = client?.manifest.scopes.find(
    (scope) => scope.id === scopeId,
  );
  // The opening view draws the overview only; a floor's plan is fetched once
  // its detail is wanted (zoom, route focus, located place or chosen floor).
  const planWanted = visitorPlanWanted({
    scopeKey,
    admitted:
      !!client &&
      !!selectedScope &&
      !!publishedVisitorPlanReceipt(client.manifest, selectedScope),
    locked,
    mode,
    detail,
    requestedDetailScope,
    shownScope,
  });
  const currentPlan = planState?.scopeKey === scopeKey ? planState : undefined;
  const visiblePlan =
    planWanted && currentPlan?.status === "ready"
      ? currentPlan.plan
      : undefined;
  const loadingPlan =
    planWanted && (!currentPlan || currentPlan.status === "loading");
  const showLegacyDetail =
    !visiblePlan &&
    !locked &&
    !!(current?.display || (wantsDrawing && current?.compact)) &&
    !!current.context &&
    (!planWanted || currentPlan?.status === "missing");
  const physicalPaths = showRouteHeights(
    showLegacyDetail,
    mode,
    !!client?.shell.display.nativeIndoorEnvelopes,
  );
  useEffect(() => {
    if (!client || !selectedScope || !planWanted) return;
    const controller = new AbortController();
    setPlanState({ scopeKey, status: "loading" });
    void loadPublishedVisitorPlan(client.manifest, selectedScope, {
      manifestUrl: client.manifestUrl,
      signal: controller.signal,
      offline: client.offlineOnly,
      deferCacheWrite: true,
    })
      .then((plan) => {
        if (controller.signal.aborted) return;
        setPlanState({ scopeKey, status: plan ? "ready" : "missing", plan });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted && !isAbort(error))
          setPlanState({ scopeKey, status: "error", error: message(error) });
      });
    return () => controller.abort();
  }, [client, selectedScope, planWanted, scopeKey, planRetry]);
  useEffect(() => {
    if (!visiblePlan) return;
    // An explicit visit to 3D may have decoded the large floor. Returning to
    // its checked 2D drawing releases that UI reference, retaining the route.
    setCurrent((old) =>
      old?.scope.id === visiblePlan.scopeId && (old.display || old.compact)
        ? { scope: old.scope, overview: old.overview }
        : old,
    );
  }, [visiblePlan]);
  // Zooming out changes presentation, not the lifetime of an active floor.
  // Large floors cannot fit the bounded LRU; keep only the currently selected
  // floor in current, and do not restart its worker on threshold crossings.
  const requestDetail =
    !locked &&
    (detail || mode !== "2d" || requestedDetailScope === scopeKey) &&
    (!planWanted || currentPlan?.status === "missing");
  const useCompact =
    !!import.meta.env.VITE_VISITOR_FLOORS_SHA256 &&
    wantsDrawing &&
    requestDetail &&
    !client?.offlineOnly;
  const currentScopeFailure =
    scopeFailure?.scopeKey === scopeKey && scopeFailure.detail === requestDetail
      ? scopeFailure
      : undefined;
  useEffect(() => {
    if (detail) setRequestedDetailScope(scopeKey);
  }, [detail, scopeKey]);
  const shownCurrent = useMemo(
    () =>
      current && !showLegacyDetail && (current.display || current.compact)
        ? { scope: current.scope, overview: current.overview }
        : current,
    [current, showLegacyDetail],
  );
  useEffect(() => {
    if (!client || !scopeId) return;
    const wanted = client.manifest.scopes.find((scope) => scope.id === scopeId);
    const sameScope =
      current?.scope.id === scopeId &&
      current.scope.display.descriptor.bindingSha256 ===
        wanted?.display.descriptor.bindingSha256;
    if (
      sameScope &&
      (!requestDetail || current?.display || (useCompact && current?.compact))
    ) {
      setLoading(false);
      return;
    }
    if (calculating) {
      setCurrent((old) => (old?.scope.id === scopeId ? old : undefined));
      return;
    }
    const controller = new AbortController();
    const sequence = ++scopeSequence.current;
    let release: (() => void) | undefined;
    setLoading(true);
    setError("");
    setScopeFailure(undefined);
    setCurrent((old) => (old?.scope.id === scopeId ? old : undefined));
    const run = async () => {
      if (requestDetail) {
        // Idle exact route graphs occupy GB-scale heaps. Retain the visible
        // route result, release its worker, and wait for actual teardown.
        routes.dispose();
        await waitForWorkerSlot(
          floorPreparationReady(heavyWorkerSchedule, true),
          controller.signal,
        );
        release = heavyWorkerSchedule.begin("floor");
      }
      if (useCompact && wanted) {
        const compact = await loadVisitor3dFloor(
          client.manifest,
          wanted,
          controller.signal,
        );
        controller.signal.throwIfAborted();
        if (compact)
          return {
            scope: wanted,
            overview: compact.overview,
            context: compact.context,
            compact,
          };
      }
      return client.selectScope(scopeId, {
        detail: requestDetail,
        signal: controller.signal,
      });
    };
    run()
      .then((next) => {
        if (!controller.signal.aborted && sequence === scopeSequence.current)
          setCurrent(next);
      })
      .catch((error) => {
        if (
          !controller.signal.aborted &&
          sequence === scopeSequence.current &&
          !isAbort(error)
        )
          setScopeFailure({
            scopeKey,
            detail: requestDetail,
            message: message(error),
          });
      })
      .finally(() => {
        release?.();
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
    // Current is the result of this effect, not a trigger for a second request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    client,
    scopeId,
    requestDetail,
    useCompact,
    calculating,
    routes,
    scopeRetry,
  ]);
  // Loading and checking campus routing takes many seconds on a cold start.
  // Once a visitor picks a start or destination (or opens a directions link),
  // prepare it in the background so Calculate mostly waits for the route
  // itself. The warmup yields to floor preparation and never runs twice.
  const routeIntent = !useCentral && !!(start || end);
  useEffect(() => {
    if (!client || !routeIntent) return;
    const warmup = scheduleRouteWarmup(
      heavyWorkerSchedule,
      () => {
        const preparation = routes.prepare(
          client.manifestUrl,
          client.manifest,
          {
            preferHttpBrotli: client.httpBrotliEnabled,
            offline: client.offlineOnly,
          },
        );
        return {
          // A request taking over finishes the warmup. A worker released for
          // floor work stays pending: the schedule abandons it and restarts.
          promise: preparation.promise.catch((error: unknown) =>
            isAbort(error) && !preparationTakenOver(error)
              ? new Promise<never>(() => {})
              : Promise.reject(error),
          ),
          abandon: preparation.cancel,
        };
      },
      {
        onReady: () => {},
        // Calculate repeats the same checked load and reports its own error.
        onError: () => {},
        releaseIdle: () => routes.releaseIdle(),
      },
    );
    return () => warmup.dispose();
  }, [client, routeIntent, routes]);
  const campusRecords = useMemo(
    () =>
      client && compatibleCampus ? campusVisitorRecords(client.shell) : [],
    [client, compatibleCampus],
  );
  const records = useCentral ? campusRecords : client?.shell.records;
  const roomPlaces = useMemo(
    () =>
      client && records
        ? records.filter(
            (record) =>
              (useCentral &&
                ((record.access !== "staff" && campusReference(record.key)) ||
                  campusEndpoint(record))) ||
              !isHorizontalCirculationAnnotation(client.shell, record),
          )
        : [],
    [client, records, useCentral],
  );
  const matches = client
    ? progressivePlaceSearchMatches(
        roomPlaces,
        client.shell,
        search,
        useCentral,
      )
    : [];
  const selectedPlace = records?.find((record) => record.key === selected);
  const startPlace = records?.find((record) => record.key === start);
  const endPlace = records?.find((record) => record.key === end);
  const unknownAccessEndpointRoles = [
    ...(startPlace?.access === "unknown" ? ["starting place"] : []),
    ...(endPlace?.access === "unknown" ? ["destination"] : []),
  ];
  let offlineDownloadLabel = "Download complete map for offline use";
  let offlineStatusText = "";
  if (downloading) {
    if (offline && offline.completedAssets >= offline.totalAssets) {
      offlineDownloadLabel = "Finishing offline setup…";
      offlineStatusText =
        "Finishing offline setup. Keep this page open until the map and app are saved.";
    } else {
      offlineDownloadLabel = "Downloading map…";
      offlineStatusText = "Downloading map…";
      if (offline)
        offlineStatusText = `Downloading map: ${offline.completedAssets} / ${offline.totalAssets} map files saved.`;
    }
  } else if (offline?.complete) {
    let directionsStatus =
      "You can request directions offline; the first route may take longer to prepare.";
    if (offline.directionsCache === "saved")
      directionsStatus = "Directions are saved for offline use.";
    offlineStatusText = `Complete map and app saved for offline use. ${directionsStatus}`;
  } else if (offline) {
    offlineDownloadLabel = "Resume map download";
    offlineStatusText = `Download paused. ${offline.completedAssets} / ${offline.totalAssets} map files saved. Resume to finish offline setup.`;
  }
  const mapChoicePlaces = (records ?? []).filter((record) =>
    mapChoices.includes(record.key),
  );
  const pickPlanPlaces = useCallback(
    (keys: string[]) => {
      setMapNotice("");
      const places = keys.filter((key) =>
        roomPlaces.some(
          (record) =>
            record.key === key &&
            ((useCentral &&
              ((record.access !== "staff" && campusReference(record.key)) ||
                campusEndpoint(record))) ||
              !isVisitorHallway(record)),
        ),
      );
      if (places.length === 1) {
        setSelected(places[0]);
        setMapChoices([]);
      } else setMapChoices(places);
    },
    [roomPlaces, useCentral],
  );
  let selectedUnavailable = selectedPlace
    ? visitorEndpointUnavailableReason(selectedPlace, "pathway")
    : undefined;
  if (selectedPlace && !selectedUnavailable) {
    if (useCentral && !centralEndpoint(selectedPlace))
      selectedUnavailable =
        "No public campus stop is available for this place.";
    else if (
      !useCentral &&
      client &&
      isHorizontalCirculationAnnotation(client.shell, selectedPlace)
    )
      selectedUnavailable = "This label identifies a shared passage.";
  }
  const endpointPlaces = useMemo(
    () =>
      roomPlaces.filter((record) =>
        useCentral
          ? campusEndpoint(record)
          : !visitorEndpointUnavailableReason(record, "pathway"),
      ),
    [roomPlaces, useCentral],
  );
  const pausedTrip = useRef<PausedTrip>();
  const changeNetwork = (requested: typeof central) => {
    if (!client || !compatibleCampus || central === requested) return;
    resetDirections();
    const result = selectTrip(
      client,
      { start, end },
      { central, next: requested, mode: profile },
      (key) => {
        const place = (requested ? campusRecords : client.shell.records).find(
          (r) => r.key === key,
        );
        return requested === null
          ? !!place &&
              !isHorizontalCirculationAnnotation(client.shell, place) &&
              !visitorEndpointUnavailableReason(place, "pathway")
          : campusEndpoint(place);
      },
      pausedTrip.current,
    );
    pausedTrip.current = result.save;
    if (central === null && result.next !== null && selectedScope) {
      const untouched =
        !shownScope && !selected && scopeId === client.manifest.defaultScopeId;
      const origin = untouched
        ? campusRecords.find((r) => r.key === (result.start || result.end))
        : undefined;
      // A fresh central visit starts on the journey's floor or Floor 1.
      // Keep an explicitly chosen basement, reference or other storey.
      const preferred = campusFloorChoices(
        client.manifest.scopes,
        untouched ? origin?.levelId : selectedScope.levelIds[0],
      ).preferred;
      if (preferred && preferred.id !== scopeId) {
        setScopeId(preferred.id);
        if (!untouched) showScope(preferred.id);
      }
    }
    setCentral(result.next);
    setProfile(result.mode);
    setStart(result.start);
    setEnd(result.end);
    setRouteMessage(result.notice);
  };
  const openCampus = () => {
    const mode = central ?? profile;
    if (start || end) campus.open({ from: start, to: end, mode });
    else if (
      selectedPlace &&
      selectedPlace.access !== "staff" &&
      campusProjectLink(client?.shell.source, {
        place: selectedPlace.key,
        mode,
      })
    )
      campus.open({ place: selectedPlace.key, mode });
    else campus.open({ levelIds: selectedScope?.levelIds, mode });
  };
  const networkPicker = compatibleCampus ? (
    <div className="campus-controls">
      <CampusNetworkPicker
        profile={central}
        onChange={changeNetwork}
        filters={campus.filters}
        onFilters={(next) => {
          resetDirections();
          campus.changeFilters(next);
        }}
        onOpen={openCampus}
        fallbackMode={profile}
      />
      {useCentral && (
        <>
          <label className="campus-guides-check">
            <input
              type="checkbox"
              checked={showGuides}
              onChange={(e) => setShowGuides(e.target.checked)}
            />{" "}
            Show central hallway paths
          </label>
          {showGuides && (
            <div
              className="campus-line-key"
              aria-label="Central hallway legend"
            >
              <span>Hallway</span>
              <span>Door approach</span>
              <span>Check access</span>
            </div>
          )}
        </>
      )}
    </div>
  ) : null;
  const selectEndpoint = (target: "start" | "end") => {
    if (!selectedPlace || selectedUnavailable) return;
    resetDirections();
    if (target === "start") setStart(selectedPlace.key);
    else setEnd(selectedPlace.key);
    if (directionsRef.current) directionsRef.current.open = true;
    (target === "start" ? endRef : startRef).current?.focus();
  };
  const scopeForPlace = (levelId: number, building: string) => {
    return progressivePlaceScope(navigationScopes, scopeId, levelId, building);
  };
  const focusInstruction = (step: ProjectStep) => {
    const preview = progressiveInstructionPreview(
      navigationScopes,
      scopeId,
      step,
    );
    if (!preview) {
      setMapNotice(
        "The floor for this instruction is not available in this map publication.",
      );
      setFocus(undefined);
      return;
    }
    setMapNotice("");
    if (preview.scope.id !== scopeId) setScopeId(preview.scope.id);
    showScope(preview.scope.id);
    setFocus(
      preview.position
        ? { point: preview.position, kind: "instruction" }
        : undefined,
    );
  };
  const previewStep = (index: number) => {
    const step = steps[index];
    if (!step) return;
    setActiveStep(index);
    focusInstruction(step);
  };
  const focusTargets = (place?: VisitorPlace): CampusArrival[] => {
    if (!place) return [];
    return campusFocusTargets(
      place,
      useCentral && routeData && campusEndpoint(place) ? routeData : undefined,
    );
  };
  const locate = (key: string, door?: number | null) => {
    const record = records?.find((entry) => entry.key === key);
    if (!record || !client) return;
    const options = focusTargets(record);
    if (options.length > 1 && door == null) {
      setDoorChoice({ place: record, options });
      return;
    }
    const target =
      door == null ? options[0] : options.find((o) => o.door === door);
    if (door != null && !target) return;
    const scope = scopeForPlace(
      target?.levelId ?? record.levelId,
      record.building,
    );
    if (!scope) {
      setError("This floor is not available in this map publication.");
      return;
    }
    setScopeId(scope.id);
    showScope(scope.id);
    setMapNotice(
      target?.label
        ? record.number + " · " + target.label + " · Hallway approach"
        : "",
    );
    setSelected(key);
    setMapChoices([]);
    const point = target?.position;
    setFocus(
      point ? { point: [point[0], point[1]], kind: "place" } : undefined,
    );
    setSearch("");
  };
  const calculate = async () => {
    if (!client || !start || !end) return;
    if (sameRoutePlace(start, end)) {
      resetDirections();
      setRouteMessage(
        "Departure and destination are the same place. Choose another destination.",
      );
      return;
    }
    const requestEpoch = ++routeEpoch.current;
    const requestedMap = mapEpoch.current;
    const controller = new AbortController();
    routeWaiting.current = controller;
    let release: (() => void) | undefined;
    setCalculating(true);
    setRoute(null);
    setSteps([]);
    setActiveStep(0);
    setRouteSummary({ transitPlaces: [] });
    setMapNotice("");
    setRouteMessage("Loading and checking directions…");
    try {
      await waitForWorkerSlot(
        routeRequestReady(heavyWorkerSchedule, true),
        controller.signal,
      );
      if (
        controller.signal.aborted ||
        requestEpoch !== routeEpoch.current ||
        requestedMap !== mapEpoch.current
      )
        return;
      release = heavyWorkerSchedule.begin("route");
      const result = await routes.request(
        client.manifestUrl,
        client.manifest,
        start,
        end,
        profile,
        {
          preferHttpBrotli: client.httpBrotliEnabled,
          offline: client.offlineOnly,
        },
        { endpointMode: "pathway", allowOtherRoomTransit },
      ).promise;
      if (
        requestEpoch !== routeEpoch.current ||
        requestedMap !== mapEpoch.current
      )
        return;
      setRoute(result.value.route);
      setSteps(result.steps);
      setActiveStep(0);
      setRouteSummary(result.summary);
      setRouteMessage(
        result.value.route
          ? `${Math.round(result.value.route.distanceMetres)} m`
          : visitorRouteFailureMessage(
              result.value.diagnostic,
              profile,
              !allowOtherRoomTransit,
            ),
      );
      if (result.value.route) {
        if (journeyRef.current) journeyRef.current.open = false;
        locate(start);
        const paths = result.value.route.paths;
        const scope =
          startPlace && scopeForPlace(startPlace.levelId, startPlace.building);
        if (
          scope &&
          routeData &&
          paths.length > 0 &&
          paths.every(
            (p) =>
              p.levelIds.length > 0 &&
              p.levelIds.every((level) => level === startPlace!.levelId),
          )
        ) {
          const bounds = new LngLatBounds();
          for (const path of paths)
            for (const point of path.pointsFeet)
              bounds.extend(geographicPoint(routeData, point));
          if (!bounds.isEmpty())
            setFocus({ scope: scope.id, routeBounds: bounds });
        } else if (result.steps[0]) {
          focusInstruction(result.steps[0]);
        }
      }
    } catch (error) {
      if (
        !isAbort(error) &&
        requestEpoch === routeEpoch.current &&
        requestedMap === mapEpoch.current
      )
        setRouteMessage(message(error));
    } finally {
      release?.();
      if (
        requestEpoch === routeEpoch.current &&
        requestedMap === mapEpoch.current
      )
        setCalculating(false);
    }
  };
  // Predict a route in the campus model without touching the native graph,
  // route worker, prepared display or publication manifest.
  const calculateCampus = async () => {
    if (!useCentral || !routeData || !client || !start || !end) return;
    resetDirections();
    if (sameRoutePlace(start, end)) {
      setRouteMessage(
        "Departure and destination are the same place. Choose another destination.",
      );
      return;
    }
    if (!campusEndpoint(startPlace) || !campusEndpoint(endPlace)) {
      setRouteMessage("Choose two places with public campus stops.");
      return;
    }
    const requestEpoch = routeEpoch.current;
    const requestedMap = mapEpoch.current;
    const controller = new AbortController();
    routeWaiting.current = controller;
    const stale = () =>
      controller.signal.aborted ||
      requestEpoch !== routeEpoch.current ||
      requestedMap !== mapEpoch.current;
    setCalculating(true);
    setRouteMessage("Checking the campus route…");
    try {
      const result = await routeCentral(
        routeData,
        start,
        end,
        central,
        excludedStairs,
        controller.signal,
        campus.filters,
      );
      if (stale()) return;
      setRouteSummary({ transitPlaces: [], campusWarnings: result.warnings });
      const journey = result.route;
      if (!journey) {
        setRouteMessage(
          result.error ?? "No campus route meets these settings.",
        );
        return;
      }
      const label = (record: VisitorPlace) =>
        [record.number, record.name].filter(Boolean).join(" · ") || record.key;
      const instructions = centralStepInstructions(
        routeData,
        journey,
        label(startPlace),
        label(endPlace),
      );
      setRoute(journey);
      setSteps(instructions);
      setRouteMessage(
        "Campus model · " + journey.distanceMetres.toFixed(1) + " m",
      );
      if (journeyRef.current) journeyRef.current.open = false;
      setSelected("");
      setMapChoices([]);
      setSearch("");
      // Use the resolved stop plane. The number 04-124 is recorded at the
      // lower level while its actual rotunda arrival is on the raised slab.
      const first = instructions[0] ?? startPlace;
      const scope = scopeForPlace(first.levelId, first.building);
      const paths = journey.paths;
      if (
        scope &&
        paths.length > 0 &&
        paths.every(
          (path) =>
            path.levelIds.length > 0 &&
            path.levelIds.every((id) => scope.levelIds.includes(id)),
        )
      ) {
        const bounds = new LngLatBounds();
        for (const path of paths)
          for (const point of path.pointsFeet)
            bounds.extend(geographicPoint(routeData, point));
        if (!bounds.isEmpty()) {
          setScopeId(scope.id);
          showScope(scope.id);
          setFocus({ scope: scope.id, routeBounds: bounds });
          return;
        }
      }
      if (instructions[0]) focusInstruction(instructions[0]);
      else locate(start);
    } catch (error) {
      if (!isAbort(error) && !stale()) setRouteMessage(message(error));
    } finally {
      if (!stale()) setCalculating(false);
    }
  };
  const fullDownload = async () => {
    if (!client) return;
    const controller = new AbortController();
    offlineController.current = controller;
    const requestedMap = mapEpoch.current;
    setDownloading(true);
    setError("");
    try {
      const completeMap = await client.downloadOffline((progress) => {
        if (requestedMap === mapEpoch.current)
          setOffline({ ...progress, complete: false });
      }, controller.signal);
      for (const scope of client.manifest.scopes) {
        if (!publishedVisitorPlanReceipt(client.manifest, scope)) continue;
        const plan = await loadPublishedVisitorPlan(client.manifest, scope, {
          manifestUrl: client.manifestUrl,
          signal: controller.signal,
        });
        if (!plan)
          throw new Error(
            "A floor could not be saved. Retry the map download.",
          );
        const saved = await loadPublishedVisitorPlan(client.manifest, scope, {
          manifestUrl: client.manifestUrl,
          signal: controller.signal,
          offline: true,
        });
        if (!saved)
          throw new Error("A floor could not be verified in offline storage.");
      }
      await prepareVisitorOfflineShell({
        signal: controller.signal,
      });
      await client.verifyOfflineInventory(controller.signal);
      // Confirm coexistence after all other assets have consumed storage.
      for (const scope of client.manifest.scopes) {
        if (!publishedVisitorPlanReceipt(client.manifest, scope)) continue;
        const saved = await loadPublishedVisitorPlan(client.manifest, scope, {
          manifestUrl: client.manifestUrl,
          signal: controller.signal,
          offline: true,
        });
        if (!saved)
          throw new Error("A floor could not be verified in offline storage.");
      }
      if (requestedMap === mapEpoch.current) {
        setOffline(completeMap);
      }
    } catch (error) {
      if (!isAbort(error) && requestedMap === mapEpoch.current)
        setError(message(error));
    } finally {
      if (requestedMap === mapEpoch.current) setDownloading(false);
    }
  };
  const shell = client?.shell;
  const routeData = useMemo<IndoorDataset | undefined>(
    () =>
      shell
        ? {
            format: "reviter-indoor",
            version: 1,
            generator: "reviter/indoor-pipeline-1",
            source: shell.source,
            alignment: shell.alignment,
            floors: shell.floors,
            nativeLevels: shell.nativeLevels,
            records: [],
            nodes: [],
            edges: [],
            walls: [],
            issues: [],
            report: shell.report,
          }
        : undefined,
    [shell],
  );
  const { ids: excludedStairs } = useStairExclusions(routeData);
  const legacyLoadingMessage = current
    ? "Preparing interactive room details… You can keep zooming."
    : "Loading map…";
  const instruction = steps[activeStep];
  const instructionPreview = instruction
    ? progressiveInstructionPreview(navigationScopes, scopeId, instruction)
    : undefined;
  let instructionWarning =
    "Check permission to pass through rooms on this route.";
  if (route && route.unknownAccessAreas.length > 0)
    instructionWarning = "Public access is unknown for parts of this route.";
  else if (route && route.unknownAccessibilityEdges > 0)
    instructionWarning =
      "Step-free access is unconfirmed for parts of this route.";

  useEffect(() => {
    if (!route || steps.length === 0) return;
    if (directionsRef.current) directionsRef.current.open = true;
    const panel = panelRef.current;
    const instruction = instructionRef.current;
    if (panel && instruction)
      panel.scrollTop +=
        instruction.getBoundingClientRect().top -
        panel.getBoundingClientRect().top -
        panel.clientTop;
  }, [route, steps.length]);

  return (
    <main className="progressive-visitor">
      {campus.dialog}
      {doorChoice && useCentral && (
        <DoorChoice
          place={doorChoice.place.number}
          options={doorChoice.options}
          onPick={(item) => {
            setDoorChoice(undefined);
            locate(doorChoice.place.key, item.door);
          }}
          onCancel={() => setDoorChoice(undefined)}
        />
      )}
      <header>
        <h1>UNBC campus map</h1>
        {configuredMap && (
          <button
            onClick={() => void load(url, true)}
            disabled={!url || loading}
          >
            Open saved map
          </button>
        )}
        <details
          className="visitor-map-tools"
          open={configuredMap ? undefined : true}
        >
          <summary>Map tools</summary>
          <div className="visitor-map-tool-content">
            <Link to="/projects/indoor">Indoor maps</Link>
            {!client && <Link to="/projects/campus">Four campus floors</Link>}
            {networkPicker}
            {import.meta.env.VITE_UNBC_CENTRAL_BUNDLE === "1" ? (
              <Link
                to={campusHostPath(
                  "indoor",
                  import.meta.env.BASE_URL,
                  compatibleCampus
                    ? {
                        source: client?.shell.source,
                        start,
                        end,
                        mode: profile,
                        central,
                      }
                    : undefined,
                  import.meta.env.VITE_UNBC_PROGRESSIVE === "1" ||
                    compatibleCampus,
                )}
              >
                Full OpenIndoorMaps
              </Link>
            ) : (
              <a
                href={`${import.meta.env.BASE_URL}index.html#/projects/indoor?package=%2Fdata%2Funbc-full%2Fproject.json&manifest=%2Fdata%2Funbc%2Fmanifest.json&view=2d`}
              >
                Full OpenIndoorMaps
              </a>
            )}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void load(url);
              }}
            >
              <label>
                Map manifest URL
                <input
                  aria-label="Map manifest URL"
                  type="url"
                  required
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder="https://…/manifest.json"
                />
              </label>
              <button type="submit">Open map</button>
              {!configuredMap && (
                <button
                  type="button"
                  onClick={() => void load(url, true)}
                  disabled={!url}
                >
                  Open saved map
                </button>
              )}
            </form>
          </div>
        </details>
      </header>
      {(error || currentScopeFailure) && (
        <div role="alert">
          {error && <p>{error}</p>}
          {currentScopeFailure && <p>{currentScopeFailure.message}</p>}
          {!client && (
            <button onClick={() => void load(url)} disabled={loading || !url}>
              Retry loading map
            </button>
          )}
          {currentScopeFailure && (
            <button
              onClick={() => setScopeRetry((value) => value + 1)}
              disabled={loading}
            >
              Retry selected floor
            </button>
          )}
        </div>
      )}
      {drawingError && wantsDrawing && (
        <p role="status">
          Extra 3D details could not be verified. Showing the checked floor
          only.
        </p>
      )}
      {storageError && (
        <p role="status">Offline storage is unavailable: {storageError}</p>
      )}
      {client && (
        <div className="visitor-layout">
          <aside ref={panelRef} className="visitor-panel">
            {client.manifest.unavailableScopes.length > 0 && (
              <p role="status">
                Some floors are unavailable in this publication. Only the listed
                floors can be viewed; a complete offline map is unavailable.
              </p>
            )}
            <label>
              Floor
              <select
                aria-label="Floor"
                value={scopeId}
                onChange={(event) => {
                  setScopeId(event.target.value);
                  showScope(event.target.value);
                  setSelected("");
                  setMapChoices([]);
                  setFocus(undefined);
                }}
              >
                {(floorChoices?.main ?? client.manifest.scopes).map((scope) => (
                  <option value={scope.id} key={scope.id}>
                    {floorChoices
                      ? "Floor " + campusFloorForLevels(scope.levelIds)
                      : scope.label}
                  </option>
                ))}
                {floorChoices && floorChoices.other.length > 0 && (
                  <optgroup label="More levels">
                    {floorChoices.other.map((scope) => (
                      <option value={scope.id} key={scope.id}>
                        {campusScopeDetail(scope.levelIds, scope.label)}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            <label>
              Map view
              <select
                aria-label="Map view"
                value={mode}
                onChange={(event) => {
                  setMode(event.target.value);
                  if (event.target.value !== "2d")
                    setRequestedDetailScope(scopeKey);
                }}
              >
                <option value="2d">2D</option>
                <option value="3d">3D</option>
                <option value="relative">Native heights 3D</option>
              </select>
            </label>
            {mode === "3d" && theatresAvailable && (
              <label>
                Theatres
                <select
                  aria-label="Theatre display"
                  value={theatreSteps ? "steps" : "solid"}
                  onChange={(event) =>
                    setTheatreSteps(event.currentTarget.value === "steps")
                  }
                >
                  <option value="solid">Solid rooms</option>
                  <option value="steps">Steps</option>
                </select>
              </label>
            )}
            <label>
              <input
                type="checkbox"
                checked={!locked}
                onChange={(event) => {
                  setLocked(!event.target.checked);
                  saveBuildingOverview(!event.target.checked);
                }}
              />{" "}
              Reveal rooms when zooming in
            </label>
            <label>
              <input
                type="checkbox"
                checked={street}
                onChange={(event) => setStreet(event.target.checked)}
              />{" "}
              Street basemap (online)
            </label>
            <label>
              Find a place
              <input
                aria-label="Find a place"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Room, name, building or floor"
              />
            </label>
            {search.trim() && (
              <ul className="visitor-search">
                {matches.length === 0 && <li>No matching places.</li>}
                {matches.map((record) => (
                  <li key={record.key}>
                    <button onClick={() => locate(record.key)}>
                      {progressivePlaceLabel(record, client.shell, useCentral)}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {selectedPlace && (
              <section
                className="visitor-place-card"
                aria-label="Selected place"
              >
                <p
                  data-testid="selected-place"
                  data-place-key={selectedPlace.key}
                >
                  <strong>
                    {selectedPlace.number} {selectedPlace.name}
                  </strong>
                </p>
                <p
                  className="visitor-place-context"
                  data-testid="selected-place-context"
                >
                  {progressivePlaceContext(
                    selectedPlace,
                    client.shell,
                    useCentral,
                  )}
                </p>
                {useCentral && (
                  <CampusReference
                    selected={selectedPlace}
                    records={endpointPlaces}
                    onView={(record) => locate(record.key)}
                  />
                )}
                {selectedUnavailable &&
                  !(
                    useCentral &&
                    selectedPlace.access !== "staff" &&
                    campusReference(selectedPlace.key)
                  ) && <p>{selectedUnavailable}</p>}
                {!selectedUnavailable && (
                  <div className="visitor-place-actions">
                    <button onClick={() => selectEndpoint("start")}>
                      Start here
                    </button>
                    <button onClick={() => selectEndpoint("end")}>
                      Directions to here
                    </button>
                  </div>
                )}
              </section>
            )}
            {mapChoicePlaces.length > 1 && (
              <section
                className="visitor-map-choices"
                aria-label="Choose a place"
              >
                <p>Choose the place you mean:</p>
                <ul>
                  {mapChoicePlaces.map((record) => (
                    <li key={record.key}>
                      <button onClick={() => locate(record.key)}>
                        {progressivePlaceLabel(
                          record,
                          client.shell,
                          useCentral,
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
                <button onClick={() => setMapChoices([])}>Close choices</button>
              </section>
            )}
            <details ref={directionsRef}>
              <summary>Directions</summary>
              {instruction && routeData && (
                <section
                  ref={instructionRef}
                  className="visitor-instruction"
                  aria-label="Current direction"
                >
                  <div aria-live="polite" aria-atomic="true">
                    <p
                      className="visitor-step-progress"
                      data-testid="route-step-progress"
                    >
                      Step {activeStep + 1} of {steps.length}
                    </p>
                    <p
                      className="visitor-step-context"
                      data-testid="route-step-context"
                      data-level-id={instruction.levelId}
                      data-building={instruction.building}
                    >
                      {progressivePlaceContext(
                        instruction,
                        client.shell,
                        useCentral,
                      )}
                    </p>
                    <div className="visitor-current-instruction">
                      <span aria-hidden="true">
                        <HospitalInstructionIcon instruction={instruction} />
                      </span>
                      <h2 data-testid="current-instruction">
                        {instruction.message}
                      </h2>
                    </div>
                  </div>
                  {!instructionPreview && (
                    <p
                      role="status"
                      data-testid="instruction-floor-unavailable"
                    >
                      The floor for this instruction is not available in this
                      map publication. The map remains on the previous floor.
                    </p>
                  )}
                  <p className="visitor-manual-preview">
                    Manual preview. Your position is not tracked.
                  </p>
                  <div className="visitor-step-controls">
                    <button
                      aria-label="Previous step"
                      disabled={activeStep === 0}
                      onClick={() => previewStep(activeStep - 1)}
                    >
                      Previous
                    </button>
                    <button
                      aria-label="Next step"
                      disabled={activeStep >= steps.length - 1}
                      onClick={() => previewStep(activeStep + 1)}
                    >
                      Next
                    </button>
                  </div>
                  {useCentral &&
                    (campusAccessReminder || central !== "walk") && (
                      <p
                        className="visitor-preview-warning"
                        data-testid="campus-route-note"
                      >
                        {campusAccessReminder &&
                          `Campus model. ${campusAccessReminder}`}
                        {central !== "walk" &&
                          " This filter cannot certify step-free access."}
                      </p>
                    )}
                  {route &&
                    (route.unknownAccessAreas.length > 0 ||
                      route.unknownAccessibilityEdges > 0 ||
                      routeSummary.transitPlaces.length > 0) && (
                      <p
                        className="visitor-preview-warning"
                        data-testid="instruction-warning-notice"
                      >
                        {instructionWarning} Review the warnings below.
                      </p>
                    )}
                  <details
                    className="visitor-all-steps"
                    data-testid="visitor-all-steps"
                  >
                    <summary>All steps</summary>
                    <ol aria-label="All directions steps">
                      {steps.map((step, index) => (
                        <li key={index}>
                          <button
                            aria-current={
                              index === activeStep ? "step" : undefined
                            }
                            onClick={() => previewStep(index)}
                          >
                            {step.message}
                          </button>
                        </li>
                      ))}
                    </ol>
                  </details>
                </section>
              )}
              <details ref={journeyRef} open data-testid="visitor-journey">
                <summary>{route ? "Change journey" : "Choose journey"}</summary>
                <p>
                  Choose a room or entrance you can identify as your starting
                  place. Your position is not tracked; you advance the
                  directions yourself.
                </p>
                <p>
                  Use Find a place above, then choose Start here or Directions
                  to here.
                </p>
                <label>
                  From
                  <select
                    ref={startRef}
                    aria-label="From"
                    value={start}
                    onChange={(event) => {
                      resetDirections();
                      setStart(event.target.value);
                    }}
                  >
                    {<option value="">Choose starting place</option>}
                    {!useCentral &&
                      startPlace &&
                      isHorizontalCirculationAnnotation(
                        client.shell,
                        startPlace,
                      ) && (
                        <option value={startPlace.key}>
                          {progressivePlaceLabel(
                            startPlace,
                            client.shell,
                            useCentral,
                          )}
                        </option>
                      )}
                    {endpointPlaces.map((record) => (
                      <option key={record.key} value={record.key}>
                        {progressivePlaceLabel(
                          record,
                          client.shell,
                          useCentral,
                        )}
                      </option>
                    ))}
                  </select>
                  {useCentral && startPlace && (
                    <small
                      aria-hidden="true"
                      className="visitor-place-context"
                      data-testid="journey-start-floor"
                      style={{ display: "block", overflowWrap: "anywhere" }}
                    >
                      {progressivePlaceContext(
                        startPlace,
                        client.shell,
                        useCentral,
                      )}
                    </small>
                  )}
                </label>
                <button
                  className="visitor-endpoint-focus"
                  disabled={focusTargets(startPlace).length === 0 || loading}
                  onClick={() => locate(start)}
                >
                  Show start on map
                </button>
                <label>
                  To
                  <select
                    ref={endRef}
                    aria-label="To"
                    value={end}
                    onChange={(event) => {
                      resetDirections();
                      setEnd(event.target.value);
                    }}
                  >
                    <option value="">Choose destination</option>
                    {endpointPlaces.map((record) => (
                      <option key={record.key} value={record.key}>
                        {progressivePlaceLabel(
                          record,
                          client.shell,
                          useCentral,
                        )}
                      </option>
                    ))}
                  </select>
                  {useCentral && endPlace && (
                    <small
                      aria-hidden="true"
                      className="visitor-place-context"
                      data-testid="journey-end-floor"
                      style={{ display: "block", overflowWrap: "anywhere" }}
                    >
                      {progressivePlaceContext(
                        endPlace,
                        client.shell,
                        useCentral,
                      )}
                    </small>
                  )}
                </label>
                <button
                  className="visitor-endpoint-focus"
                  disabled={focusTargets(endPlace).length === 0 || loading}
                  onClick={() => locate(end)}
                >
                  Show destination on map
                </button>
                {unknownAccessEndpointRoles.length > 0 && (
                  <p
                    className="project-access-note"
                    role="status"
                    data-testid="journey-unknown-endpoint-access"
                  >
                    Public access has not been confirmed for your{" "}
                    {unknownAccessEndpointRoles.join(" and ")}. Check with the
                    venue before following these directions.
                  </p>
                )}
                {!useCentral && profile === "accessible" && (
                  <p>
                    Uses confirmed step-free connections. Some places may have
                    no available route.
                  </p>
                )}
                <button
                  disabled={!start && !end}
                  onClick={() => {
                    resetDirections();
                    setStart(end);
                    setEnd(start);
                  }}
                >
                  Swap places
                </button>
                {networkPicker}
                {useCentral ? (
                  <p className="project-access-note">
                    This route uses public stops in the campus model. Check
                    access and operating lifts before travel.
                    {central !== "walk" &&
                      " This filter cannot certify step-free access."}
                  </p>
                ) : (
                  <>
                    <label>
                      Route preference
                      <select
                        aria-label="Route preference"
                        value={profile}
                        onChange={(event) => {
                          resetDirections();
                          setProfile(
                            event.target.value as "public" | "accessible",
                          );
                        }}
                      >
                        <option value="public">Walking</option>
                        <option value="accessible">Step-free</option>
                      </select>
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={allowOtherRoomTransit}
                        onChange={(event) => {
                          resetDirections();
                          setAllowOtherRoomTransit(event.target.checked);
                        }}
                      />{" "}
                      Allow paths through other rooms
                    </label>
                  </>
                )}
                <button
                  onClick={() =>
                    void (useCentral ? calculateCampus() : calculate())
                  }
                  disabled={!start || !end || calculating || loading}
                >
                  Get directions
                </button>
                {calculating && (
                  <button
                    onClick={() => {
                      resetDirections();
                      setRouteMessage("Directions cancelled.");
                    }}
                  >
                    Cancel directions
                  </button>
                )}
              </details>
              <p role="status" aria-live="polite" data-testid="route-status">
                {routeMessage}
              </p>
              {useCentral && campusWarnings.length > 0 && (
                <ul
                  className="project-access-note"
                  data-testid="campus-route-warnings"
                  aria-label="Campus route checks"
                >
                  {campusWarnings.map((warning, index) => (
                    <li key={index}>{warning}</li>
                  ))}
                </ul>
              )}
              {route && route.unknownAccessAreas.length > 0 && (
                <p
                  className="project-access-note"
                  data-testid="route-unknown-access"
                >
                  Public access is unknown for {route.unknownAccessAreas.length}{" "}
                  areas.
                </p>
              )}
              {route && route.unknownAccessibilityEdges > 0 && (
                <p
                  className="project-access-note"
                  data-testid="route-unknown-accessibility"
                >
                  Step-free access is unconfirmed for{" "}
                  {route.unknownAccessibilityEdges}{" "}
                  {route.unknownAccessibilityEdges === 1
                    ? "connection"
                    : "connections"}
                  .
                </p>
              )}
              {route && routeSummary.transitPlaces.length > 0 && (
                <p
                  className="project-access-note"
                  data-testid="route-transit-places"
                >
                  This route passes through{" "}
                  {routeSummary.transitPlaces
                    .map((place) => place.label)
                    .join(", ")}
                  . Check that these rooms permit passage.
                </p>
              )}
            </details>
            <button
              onClick={() => void fullDownload()}
              disabled={
                downloading || client.manifest.unavailableScopes.length > 0
              }
            >
              {offlineDownloadLabel}
            </button>
            {downloading && (
              <button onClick={() => offlineController.current?.abort()}>
                Pause download
              </button>
            )}
            {(downloading || offline) && (
              <p role="status" data-testid="offline-status">
                {offlineStatusText}
              </p>
            )}
            {client.fromCachedManifest && <p>Using the saved map revision.</p>}
          </aside>
          <section
            className="visitor-map"
            aria-label="Campus map"
            data-floor-detail={String(
              !!visiblePlan ||
                !!(shownCurrent?.display || shownCurrent?.compact),
            )}
            data-floor-plan={String(!!visiblePlan)}
            data-zoom={zoom.toFixed(2)}
            data-detail-requested={String(requestDetail)}
          >
            {current && (
              <MapProvider
                key={`${client.manifest.revisionSha256}:${current.scope.id}`}
                options={{
                  center: shell!.alignment.originGeographic,
                  zoom: 17,
                  maxZoom: 23,
                  canvasContextAttributes: { antialias: true },
                }}
                styles={street ? streetStyles : blankStyles}
              >
                <MapCanvas>
                  {visiblePlan && (
                    <PublishedVisitorPlanLayer
                      plan={visiblePlan}
                      selected={selected}
                      onPick={pickPlanPlaces}
                      onUnavailableConnector={setMapNotice}
                    />
                  )}
                  {showLegacyDetail && (
                    <DetailedLayers
                      central={useCentral}
                      shell={shell!}
                      current={current}
                      three={mode !== "2d"}
                      relative={mode === "relative"}
                      theatreSteps={theatreSteps}
                      drawing={
                        drawing?.revisionSha256 ===
                          client?.manifest.revisionSha256 &&
                        drawing?.datasetSha256 ===
                          client?.manifest.provenance.datasetSha256
                          ? drawing
                          : undefined
                      }
                      onTheatresAvailable={setTheatresAvailable}
                      selected={selected}
                      onPick={setSelected}
                    />
                  )}
                  {!visiblePlan && !showLegacyDetail && (
                    <OverviewLayers
                      overview={current.overview}
                      origin={shell!.alignment.originGeographic}
                      revealRooms={!locked}
                      shell={shell}
                    />
                  )}
                  <Camera
                    overview={current.overview}
                    scopeKey={current.scope.id}
                    three={mode !== "2d"}
                    onZoom={setZoom}
                    focus={focus}
                    fitVersion={fitVersion}
                  />
                  {useCentral && showGuides && routeData && (
                    <CampusGuides
                      key={
                        String(
                          !!(shownCurrent?.display || shownCurrent?.compact),
                        ) +
                        ":" +
                        String(!!visiblePlan) +
                        ":" +
                        String(locked)
                      }
                      data={routeData}
                      levels={current.scope.levelIds}
                      building={current.scope.building}
                      route={route}
                      excluded={excludedStairs}
                      measured={
                        central === "walk" && campus.filters.measured === true
                      }
                      avoidLifts={campus.filters.avoidLifts === true}
                      physical={physicalPaths}
                      datum={current.context?.floorDatumFeet}
                    />
                  )}
                  {useCentral &&
                    !route &&
                    mode === "2d" &&
                    selected &&
                    routeData && (
                      <CampusUpperHall
                        data={routeData}
                        selected={selected}
                        levels={current.scope.levelIds}
                        building={current.scope.building}
                      />
                    )}
                  <RouteOverlay
                    key={
                      "route:" +
                      String(
                        !!(shownCurrent?.display || shownCurrent?.compact),
                      ) +
                      ":" +
                      String(!!visiblePlan) +
                      ":" +
                      String(locked)
                    }
                    data={routeData!}
                    route={route}
                    levels={current.scope.levelIds}
                    three={mode !== "2d"}
                    physicalHeights={physicalPaths}
                    datumFeet={
                      current.context?.floorDatumFeet ??
                      Math.min(
                        ...shell!.nativeLevels
                          .filter((level) =>
                            current.scope.levelIds.includes(level.id),
                          )
                          .map((level) => level.elevationFeet),
                      )
                    }
                  />
                  <VisitorRenderStatus
                    current={shownCurrent!}
                    plan={visiblePlan}
                    mode={mode}
                    assetLoading={loading || loadingPlan}
                  />
                  <MapControls position="top-right" />
                  <div className="visitor-camera-tools">
                    <button
                      type="button"
                      onClick={() => setFitVersion((value) => value + 1)}
                    >
                      Fit campus
                    </button>
                  </div>
                </MapCanvas>
              </MapProvider>
            )}
            {(loading || loadingPlan) && (
              <div role="status" className="visitor-loading">
                {loadingPlan ? "Loading floor…" : legacyLoadingMessage}
              </div>
            )}
            {planWanted && currentPlan?.status === "error" && (
              <div role="alert" className="visitor-loading">
                <p>The floor could not be loaded: {currentPlan.error}</p>
                <button onClick={() => setPlanRetry((value) => value + 1)}>
                  Retry floor
                </button>
              </div>
            )}
            {mapNotice && (
              <div role="status" className="visitor-loading visitor-map-notice">
                <p>{mapNotice}</p>
                <button onClick={() => setMapNotice("")}>Close notice</button>
              </div>
            )}
            {!current && !loading && <p>Choose a published map to begin.</p>}
          </section>
        </div>
      )}
      {!client && loading && <p role="status">Loading map overview…</p>}
    </main>
  );
}
