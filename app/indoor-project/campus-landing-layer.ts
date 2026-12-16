import { asItinerary, journeyLabel } from "./campus-itinerary";
import { geographicPoint, type ProjectRoute } from "./routing";
import maplibregl, {
  type CustomLayerInterface,
  type Map as LibreMap,
} from "maplibre-gl";
import {
  placeCaption,
  placeEndpoint,
  placeWithLeader,
  projectStrokes,
  type MapPoint,
  type Stroke,
} from "./campus-caption-layout";
import type { IndoorDataset } from "./contract";
import type { CampusOverlay } from "./campus-hallways";
import { projectRoofLabel, type LabelBox } from "./roof-label-layer";

// Reserve space for the React visitor toolbar and native MapLibre controls
// in browse and route views. Use rendered dimensions so changing pitch
// or screen width never moves a pin.
const captionObstacles = [
  '[data-testid="project-navigation"]',
  ".project-level-trigger",
  ".project-physical-plane-picker",
  ".campus-tools",
  ".project-view-switch",
  ".project-theatre-mode",
  ".project-route-focus",
  // Only floating instructions cover the map. The side panel scrolls
  // beside or below it, and clips its own contents. A scrolled-out card's
  // bounding rect can otherwise hide both boarding labels on a phone.
  '[aria-label="Current direction"]:not(.visitor-panel *)',
  '[data-testid="mobile-route-floor"]',
  ".project-published-loading",
  ".visitor-camera-tools",
  ".visitor-map-notice",
  ".maplibregl-ctrl-group",
  ".maplibregl-ctrl-attrib",
  'button[aria-label="Zoom in"]',
  'button[aria-label="Zoom out"]',
  'button[aria-label="Reset north"]',
  'button[aria-label="Reset pitch"]',
  'button[aria-label="Toggle fullscreen"]',
].join(",");

type Pin = {
  button: HTMLButtonElement;
  text: HTMLSpanElement;
  rise?: string;
  xy: number[];
  z: number;
  compact: string;
  label: string;
  detail: string;
  width: number;
  height: number;
  narrow?: { w: number; h: number };
  measuredText?: string;
  brief?: {
    text: string;
    w: number;
    h: number;
    original: ChildNode[];
  };
};

/** Leave six screen pixels of a short rise visible where possible. Only
 * pair the visible ends of the same saved flight. A tilted camera can
 * foreshorten a flight even when the map is zoomed all the way in. */
export function shortRiseIconLimits(
  visible: readonly { pin: { rise?: string }; x: number; y: number }[],
) {
  const first = new Map<string, { x: number; y: number }>();
  const limits = new Map<string, number>();
  for (const { pin, x, y } of visible) {
    if (!pin.rise) continue;
    const from = first.get(pin.rise);
    if (!from) {
      first.set(pin.rise, { x, y });
      continue;
    }
    const span = Math.hypot(x - from.x, y - from.y);
    const diameter = Math.max(4, Math.floor(span - 6));
    // 19 px is the largest icon (boarding on an active trip).
    if (diameter < 19) limits.set(pin.rise, diameter);
  }
  return limits;
}

/** Distinguish adjacent flights that share the same rise, direction and
 * step count. The cue still supplies the count, movement and destination. */
export function landingCaption(label: string, name?: unknown) {
  if (typeof name !== "string" || !name.trim()) return label;
  const title = name.trim();
  return label.replace(/^(?:(\d+) )?[Ss]teps(?= · )/, (_, count) =>
    count
      ? count + " " + title.charAt(0).toLowerCase() + title.slice(1)
      : title,
  );
}

/** Preserve the flight name, direction and rise when neither of the
 * ordinary browse captions fits. Journey instructions always remain full. */
export function briefLandingCaption(label: string) {
  const match = /^(.+) · (Up|Down) (\d+(?:\.\d+)?) m$/.exec(label);
  if (!match) return;
  return match[1] + (match[2] === "Up" ? " ↑" : " ↓") + match[3] + "\u202Fm";
}

/** Two runs of a repeated stair assembly can share the same source ID and
 * floor. Only the run to the itinerary's next floor is a boarding point. */
export function landingCue(
  journey: ReturnType<typeof asItinerary>,
  connectorId: string,
  levelId: number,
  targetLevelId?: number,
) {
  if (journey && targetLevelId !== undefined) {
    const step = journey.campusChanges.find(
      (leg) =>
        leg.id === connectorId &&
        leg.from === levelId &&
        leg.to === targetLevelId,
    );
    if (!step) return;
    return journeyLabel(
      { ...journey, campusChanges: [step] },
      connectorId,
      levelId,
    );
  }
  return journeyLabel(journey, connectorId, levelId);
}

/** Shared visitor overlay. Project each landing at the same elevation as its
 * walking ribbon. Ground-level symbols can disappear under elevated slabs. */
export function campusLandingLayer(
  id: string,
  guides: CampusOverlay | undefined,
  data: IndoorDataset,
  datumFeet?: number,
  route?: ProjectRoute | null,
  shownLevels?: readonly number[],
  building?: string,
): CustomLayerInterface {
  let map: LibreMap,
    panel: HTMLDivElement,
    active: HTMLButtonElement | undefined;
  let pins: Pin[] = [];
  const strokes: Stroke[] = [];
  const journey = asItinerary(route);
  const endpoints: { label: HTMLSpanElement; xy: number[]; z: number }[] = [];
  function select(button?: HTMLButtonElement) {
    active?.setAttribute("aria-expanded", "false");
    active = button;
    active?.setAttribute("aria-expanded", "true");
    map.triggerRepaint();
  }
  let tools: ResizeObserver | undefined;
  const dismiss = () => {
    if (active) select();
  };
  return {
    id,
    type: "custom",
    renderingMode: "2d",
    onAdd(instance) {
      map = instance;
      panel = document.createElement("div");
      panel.className = "campus-landings";
      panel.setAttribute("role", "group");
      panel.setAttribute("aria-label", "Hallway landings");
      map.getCanvasContainer().append(panel);
      map.on("click", dismiss);
      // Recalculate label positions once the directions card has settled
      // or a loading notice is removed, even without a new camera gesture.
      if (typeof ResizeObserver !== "undefined") {
        tools = new ResizeObserver(() => {
          if (panel.isConnected) map.triggerRepaint();
        });
        for (const el of panel.ownerDocument.querySelectorAll(captionObstacles))
          tools.observe(el);
      }
      const levels = new Map(
        data.nativeLevels.map((l) => [l.id, l.elevationFeet]),
      );
      // Read the same visible guides, heights and active paths as the two
      // line layers. Only the initial pass converts geographic coordinates.
      function project(xy: number[], feet: number, offset: number) {
        const height =
          datumFeet === undefined
            ? 0
            : (feet - datumFeet) * data.alignment.verticalMetresPerFoot +
              offset;
        if (!Number.isFinite(height + xy[0] + xy[1])) return;
        return maplibregl.MercatorCoordinate.fromLngLat([xy[0], xy[1]], height);
      }
      function add(
        points: (MapPoint | undefined)[],
        priority: Stroke["priority"],
      ) {
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1],
            b = points[i];
          if (a && b) strokes.push({ a, b, priority });
        }
      }
      for (const path of guides?.hallwayPaths.features ?? []) {
        const props = path.properties;
        if (!props) continue;
        const z = levels.get(props.levelId);
        add(
          path.geometry.coordinates.map((xy, i) =>
            project(xy, props.heightsFeet?.[i] ?? z, 0.045),
          ),
          props.role === "approach" ? 1 : 2,
        );
      }
      for (const path of route?.paths ?? []) {
        if (
          shownLevels &&
          !path.levelIds.some((level) => shownLevels.includes(level))
        )
          continue;
        add(
          path.pointsFeet.map((pt) =>
            project(geographicPoint(data, pt), pt[2], 0.07),
          ),
          3,
        );
      }
      panel.dataset.trip = String(!!journey);
      for (const [value, terminal] of [
        ["A", journey?.departure],
        ["B", journey?.arrival],
      ] as const) {
        if (
          !terminal ||
          !shownLevels?.includes(terminal.levelId) ||
          (building && building !== "all" && terminal.building !== building)
        )
          continue;
        const label = document.createElement("span");
        label.dataset.endpoint = value;
        label.className = "campus-endpoint";
        label.setAttribute(
          "aria-label",
          value === "A" ? "Start" : "Destination",
        );
        label.textContent = value;
        panel.append(label);
        const z =
          datumFeet === undefined
            ? 0
            : (terminal.pointFeet[2] - datumFeet) *
                data.alignment.verticalMetresPerFoot +
              0.045;
        endpoints.push({
          label,
          xy: geographicPoint(data, terminal.pointFeet),
          z,
        });
      }
      for (const f of guides?.pathConnections.features ?? []) {
        if (f.geometry.type !== "Point" || !f.properties) continue;
        const cue = landingCue(
          journey,
          f.properties.connectorId,
          f.properties.levelId,
          f.properties.measured ? f.properties.toLevelId : undefined,
        );
        const p = cue
          ? { ...f.properties, ...cue, compactLabel: cue.label }
          : f.properties;
        const name = p.kind === "local-steps" ? p.landingName : undefined;
        const label = landingCaption(p.label, name);
        const detail = landingCaption(p.detail, name);
        const button = document.createElement("button");
        button.type = "button";
        button.className = "campus-landing";
        button.dataset.connector = p.connectorId;
        if (p.measured) {
          button.dataset.measured = "true";
          button.dataset.edge = String(p.edgeId);
          button.dataset.targetLevel = String(p.toLevelId);
        }
        if (cue) button.dataset.boarding = "true";
        button.dataset.level = String(p.levelId);
        button.dataset.kind = p.kind;
        button.setAttribute(
          "aria-label",
          (p.measured ? "Measured stairs. " : "") +
            detail.replaceAll("\n", ". "),
        );
        button.setAttribute("aria-expanded", "false");
        button.title = label;
        const icon = document.createElement("span");
        icon.className = "campus-landing-icon";
        icon.textContent =
          p.direction === "Up" ? "↑" : p.direction === "Down" ? "↓" : "L";
        const text = document.createElement("span");
        text.className = "campus-landing-text";
        button.append(icon, text);
        for (const event of [
          "mousedown",
          "dblclick",
          "touchstart",
          "pointerdown",
        ])
          button.addEventListener(event, (e) => e.stopPropagation());
        button.onclick = (e) => {
          e.stopPropagation();
          select(active === button ? undefined : button);
        };
        button.onkeydown = (e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            dismiss();
          }
        };
        button.onblur = dismiss;
        panel.append(button);
        const z =
          datumFeet === undefined
            ? 0
            : ((levels.get(p.levelId) ?? datumFeet) - datumFeet) *
                data.alignment.verticalMetresPerFoot +
              0.045;
        pins.push({
          button,
          text,
          rise:
            p.sameFloor && (p.kind === "local-steps" || p.kind === "ramp")
              ? p.connectorId
              : undefined,
          xy: f.geometry.coordinates,
          z,
          label,
          compact: landingCaption(p.compactLabel, name),
          detail,
          width: 0,
          height: 0,
        });
      }
    },
    render(_, args) {
      const canvas = map.getCanvas(),
        width = canvas.clientWidth,
        height = canvas.clientHeight,
        zoom = map.getZoom();
      panel.dataset.near = String(zoom >= 19);
      const blocked: LabelBox[] = [];
      const screen = canvas.getBoundingClientRect();
      for (const el of canvas.ownerDocument.querySelectorAll<HTMLElement>(
        captionObstacles,
      )) {
        const q = el.getBoundingClientRect();
        if (
          q.width &&
          q.height &&
          q.right > screen.left &&
          q.left < screen.right &&
          q.top < screen.bottom &&
          q.bottom > screen.top
        )
          blocked.push({
            left: q.left - screen.left - 4,
            right: q.right - screen.left + 4,
            top: q.top - screen.top - 4,
            bottom: q.bottom - screen.top + 4,
          });
      }
      for (const end of endpoints) {
        const point = projectRoofLabel(
          args.defaultProjectionData.mainMatrix,
          end.xy[0],
          end.xy[1],
          end.z,
          width,
          height,
        );
        end.label.hidden =
          !point ||
          point.x < 0 ||
          point.y < 0 ||
          point.x > width ||
          point.y > height;
        if (!point || end.label.hidden) continue;
        const { x, y } = point;
        end.label.style.left = x + "px";
        end.label.style.top = y + "px";
      }
      if (endpoints.length === 2 && endpoints.every((e) => !e.label.hidden)) {
        const first = endpoints[0].label,
          last = endpoints[1].label;
        const same =
          Math.hypot(
            Number.parseFloat(first.style.left) -
              Number.parseFloat(last.style.left),
            Number.parseFloat(first.style.top) -
              Number.parseFloat(last.style.top),
          ) < 19;
        first.textContent = same ? "A·B" : "A";
        last.hidden = same;
      } else if (endpoints.length > 0)
        endpoints[0].label.textContent = endpoints[0].label.dataset.endpoint!;
      const visible = pins.flatMap((pin) => {
        const point = projectRoofLabel(
          args.defaultProjectionData.mainMatrix,
          pin.xy[0],
          pin.xy[1],
          pin.z,
          width,
          height,
        );
        if (
          !point ||
          point.x < 0 ||
          point.x > width ||
          point.y < 0 ||
          point.y > height
        ) {
          pin.button.hidden = true;
          return [];
        }
        pin.button.hidden = false;
        const { x, y } = point;
        pin.button.style.left = x + "px";
        pin.button.style.top = y + "px";
        const radius =
          journey && !pin.button.dataset.boarding && pin.button !== active
            ? 4
            : journey || zoom >= 19
              ? 9
              : 5;
        blocked.push({
          left: x - radius,
          right: x + radius,
          top: y - radius,
          bottom: y + radius,
        });
        return [{ pin, x, y }];
      });
      const projected =
        visible.length > 0 && (active || zoom >= (journey ? 16 : 18.5))
          ? projectStrokes(
              strokes,
              args.defaultProjectionData.mainMatrix,
              width,
              height,
            )
          : [];
      for (const { label } of endpoints) {
        if (label.hidden) continue;
        const w = label.offsetWidth,
          h = label.offsetHeight;
        const { dx, dy, box } = placeEndpoint(
          Number.parseFloat(label.style.left),
          Number.parseFloat(label.style.top),
          w,
          h,
          width,
          height,
          blocked,
          projected,
        );
        label.style.transform = "translate(" + dx + "px," + dy + "px)";
        const gap = Math.max(dx, dy, -dx - w, -dy - h);
        if (gap > 0) {
          label.dataset.stem =
            dx > 0 ? "left" : dy > 0 ? "above" : dx < -w ? "right" : "below";
          label.style.setProperty("--leader-length", gap + 2 + "px");
        } else delete label.dataset.stem;
        blocked.push(box);
      }
      const limits = shortRiseIconLimits(visible);
      for (const { pin } of visible) {
        if (!pin.rise) continue;
        const limit = limits.get(pin.rise);
        const value = limit === undefined ? "" : limit + "px";
        const { button } = pin;
        if (button.style.getPropertyValue("--rise-icon-limit") !== value) {
          button.style.setProperty("--rise-icon-limit", value);
          button.toggleAttribute(
            "data-compact-rise",
            limit !== undefined && limit < 14,
          );
        }
      }
      // The clicked landing gets first choice, then steps and ramps before lifts.
      const priority = (p: Pin) =>
        p.button === active
          ? 0
          : p.button.dataset.boarding
            ? 1
            : p.button.dataset.kind === "elevator"
              ? 3
              : 2;
      const fromCenter = (p: { x: number; y: number }) =>
        Math.hypot(p.x - width / 2, p.y - height / 2);
      visible.sort(
        (a, b) =>
          priority(a.pin) - priority(b.pin) ||
          (journey ? 0 : fromCenter(a) - fromCenter(b)),
      );
      for (const { pin, x, y } of visible) {
        const open = pin.button === active;
        // Where several short rises share a landing, use the existing
        // compact cue in browse mode. Full details stay on tap and on trips.
        const crowded =
          !open &&
          !journey &&
          !!pin.rise &&
          visible.some(
            (v) =>
              v.pin.rise &&
              v.pin.rise !== pin.rise &&
              Math.abs(v.x - x) < 170 &&
              Math.abs(v.y - y) < 100,
          );
        if (Object.hasOwn(pin.text.dataset, "compact") !== crowded) {
          pin.text.toggleAttribute("data-compact", crowded);
          pin.width = 0;
        }
        const copy = open
          ? pin.detail
          : journey
            ? pin.button.dataset.boarding && zoom >= 16
              ? pin.label
              : ""
            : zoom >= 19.75 && !crowded
              ? pin.label
              : zoom >= 18.5
                ? pin.compact
                : "";
        pin.text.style.visibility = "hidden";
        if (!copy) continue;
        if (pin.measuredText !== copy || !pin.width) {
          pin.measuredText = copy;
          pin.brief = undefined;
          delete pin.text.dataset.brief;
          // Let short captions wrap without separating a measurement
          // from its unit or a floor number from its label.
          pin.text.replaceChildren();
          for (const [index, part] of copy
            .split(/(\d+(?:\.\d+)? m\b|Floor \d+)/g)
            .entries()) {
            if (index % 2 === 0) pin.text.append(part);
            else {
              const together = pin.text.ownerDocument.createElement("span");
              together.style.whiteSpace = "nowrap";
              together.textContent = part;
              pin.text.append(together);
            }
          }
          delete pin.text.dataset.narrow;
          pin.width = pin.text.offsetWidth;
          pin.height = pin.text.offsetHeight;
          pin.narrow = undefined;
        }
        // For a close ramp/stair pair, let the captions fan out to
        // opposite sides of the group, keeping their original anchors.
        const crowd = journey
          ? 0
          : visible.reduce(
              (sum, m) =>
                Math.abs(m.x - x) < 80 && Math.abs(m.y - y) < 60
                  ? sum + Math.sign(m.x - x)
                  : sum,
              0,
            );
        const attempt = (w: number, h: number) =>
          placeCaption(
            x,
            y,
            w,
            h,
            width,
            height,
            blocked,
            crowd > 0,
            projected,
          );
        let position = attempt(pin.width, pin.height);
        let narrow = false;
        if ((!position || position.rank > 0) && pin.width > 82) {
          if (!pin.narrow) {
            pin.text.dataset.narrow = "";
            pin.narrow = { w: pin.text.offsetWidth, h: pin.text.offsetHeight };
          }
          const other = attempt(pin.narrow.w, pin.narrow.h);
          if (
            other &&
            (!position ||
              other.rank < position.rank ||
              (other.rank === position.rank && other.hits < position.hits))
          ) {
            position = other;
            narrow = true;
          }
        }

        if (!position || position.rank >= 2) {
          const tryLeader = (allowGuides = false) => {
            const led = (w: number, h: number) =>
              placeWithLeader(
                x,
                y,
                w,
                h,
                width,
                height,
                blocked,
                projected,
                allowGuides,
              );
            const wide = led(pin.width, pin.height);
            const clear =
              wide ?? (pin.narrow && led(pin.narrow.w, pin.narrow.h));
            if (clear) {
              position = clear;
              narrow = !wide;
            }
          };
          tryLeader();
          if (journey && (!position || position.rank === 3)) tryLeader(true);
        }
        // Only in a crowded browse view. Keep the exact surveyed anchor.
        // A shorter single line can fit between nearby runs without hiding
        // a pin, a path or the phone controls. Measure once per text variant.
        let brief = false;
        if (crowded && (!position || position.rank >= 2)) {
          const label = briefLandingCaption(copy);
          if (label) {
            if (!pin.brief) {
              const original = Array.from(pin.text.childNodes);
              pin.text.textContent = label;
              pin.text.dataset.brief = "";
              delete pin.text.dataset.narrow;
              pin.brief = {
                text: label,
                w: pin.text.offsetWidth,
                h: pin.text.offsetHeight,
                original,
              };
            }
            const { w, h } = pin.brief;
            const near = attempt(w, h);
            const short =
              near && near.rank < 2
                ? near
                : placeWithLeader(
                    x,
                    y,
                    w,
                    h,
                    width,
                    height,
                    blocked,
                    projected,
                  );
            if (short) {
              position = short;
              brief = true;
              narrow = false;
            }
          }
        }
        if (pin.brief && brief !== Object.hasOwn(pin.text.dataset, "brief")) {
          if (brief) pin.text.textContent = pin.brief.text;
          else pin.text.replaceChildren(...pin.brief.original);
          pin.text.toggleAttribute("data-brief", brief);
        }
        pin.text.toggleAttribute("data-narrow", narrow);
        const leader = position?.stem;
        if (leader && position) {
          blocked.push(leader);
          const across = leader.right - leader.left;
          const down = leader.bottom - leader.top;
          const horizontal = across > down;
          pin.text.dataset.stem = horizontal
            ? position.dx > 0
              ? "left"
              : "right"
            : position.dy > 0
              ? "above"
              : "below";
          pin.text.style.setProperty(
            "--leader-inset",
            -(horizontal ? position.dy : position.dx) + "px",
          );
          pin.text.style.setProperty(
            "--leader-length",
            Math.max(across, down) + 1 + "px",
          );
        } else delete pin.text.dataset.stem;
        // For a crowded overview, retain the tappable icon and its full
        // accessible name. Never place an automatic label across a trip.
        if (
          !open &&
          (!position || position.rank === 3 || (!journey && position.rank >= 2))
        )
          continue;
        if (position) blocked.push(position.box);
        const dx =
          position?.dx ??
          Math.max(4 - x, Math.min(12, width - x - pin.width - 4));
        const dy =
          position?.dy ??
          Math.max(4 - y, Math.min(12, height - y - pin.height - 4));
        pin.text.style.transform = "translate(" + dx + "px," + dy + "px)";
        pin.text.style.visibility = "visible";
      }
    },
    onRemove() {
      tools?.disconnect();
      tools = undefined;
      map.off("click", dismiss);
      panel?.remove();
      active = undefined;
      pins = [];
      strokes.length = 0;
      endpoints.length = 0;
    },
  };
}
