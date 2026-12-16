import { asItinerary, journeyLabel } from "./campus-itinerary";
import { geographicPoint, type ProjectRoute } from "./routing";
import type { CustomLayerInterface, Map as LibreMap } from "maplibre-gl";
import type { IndoorDataset } from "./contract";
import type { CampusOverlay } from "./campus-hallways";
import {
  projectRoofLabel,
  roofLabelCollides,
  type LabelBox,
} from "./roof-label-layer";

// Reserve space for the React visitor toolbar and native MapLibre controls
// in browse and route views. Use rendered dimensions so changing pitch
// or screen width never moves a pin.
const captionObstacles = [
  '[data-testid="project-navigation"]',
  ".project-level-trigger",
  ".project-physical-plane-picker",
  ".campus-tools",
  ".project-view-switch",
  ".project-route-focus",
  '[aria-label="Current direction"]',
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

/** Prefer a clear position beside the landing. Never move its actual anchor. */
function place(
  x: number,
  y: number,
  w: number,
  h: number,
  width: number,
  height: number,
  blocked: LabelBox[],
  leftFirst: boolean,
) {
  // When landings are close, a small vertical nudge often keeps the
  // caption beside its pin. Allow room to slide along the map edge too.
  const centered = Math.max(3 - x, Math.min(-w / 2, width - x - w - 3));
  const near = leftFirst ? -12 - w : 12;
  const far = leftFirst ? 12 : -12 - w;
  for (const [dx, dy] of [
    [near, -h / 2],
    [far, -h / 2],
    // Slide beside a toolbar corner before putting the caption over a
    // short flight between consecutive landing markers.
    [near, 12],
    [near, -12 - h],
    [far, 12],
    [far, -12 - h],
    [centered, -12 - h],
    [centered, 12],
    ...[-h / 2 - 6, -h / 2 + 6, -h - 2, 2, -h / 2 - 8, -h / 2 + 8].flatMap(
      (offset) => [
        [near, offset],
        [far, offset],
      ],
    ),
    [10, -9 - h],
    [-10 - w, -9 - h],
    [10, 9],
    [-10 - w, 9],
  ]) {
    const left = x + dx,
      top = y + dy;
    const box = {
      left: left - 2,
      top: top - 2,
      right: left + w + 2,
      bottom: top + h + 2,
    };
    if (
      box.left < 0 ||
      box.top < 0 ||
      box.right > width ||
      box.bottom > height ||
      roofLabelCollides(box, blocked)
    )
      continue;
    blocked.push(box);
    return [dx, dy];
  }
}

/** Shared visitor overlay. Project each landing at the same elevation as its
 * walking ribbon. Ground-level symbols can disappear under elevated slabs. */
export function campusLandingLayer(
  id: string,
  guides: CampusOverlay,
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
      for (const f of guides.pathConnections.features) {
        if (f.geometry.type !== "Point" || !f.properties) continue;
        const cue = journeyLabel(
          journey,
          f.properties.connectorId,
          f.properties.levelId,
        );
        const p = cue
          ? { ...f.properties, ...cue, compactLabel: cue.label }
          : f.properties;
        const detail = p.detail;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "campus-landing";
        button.dataset.connector = p.connectorId;
        if (cue) button.dataset.boarding = "true";
        button.dataset.level = String(p.levelId);
        button.dataset.kind = p.kind;
        button.setAttribute("aria-label", detail.replace("\n", ". "));
        button.setAttribute("aria-expanded", "false");
        button.title = p.label;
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
          label: p.label,
          compact: p.compactLabel,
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
        blocked.push({
          left: x - 10,
          right: x + 10,
          top: y - 20,
          bottom: y + 5,
        });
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
        const radius = journey || zoom >= 19 ? 9 : 5;
        blocked.push({
          left: x - radius,
          right: x + radius,
          top: y - radius,
          bottom: y + radius,
        });
        return [{ pin, x, y }];
      });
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
        const copy = open
          ? pin.detail
          : journey
            ? pin.button.dataset.boarding && zoom >= 16
              ? pin.label
              : ""
            : zoom >= 19.75
              ? pin.label
              : zoom >= 18.5
                ? pin.compact
                : "";
        pin.text.style.visibility = "hidden";
        if (!copy) continue;
        if (
          pin.text.textContent !== copy ||
          open ||
          pin.button.dataset.boarding
        ) {
          if (pin.text.textContent !== copy) pin.text.textContent = copy;
          pin.width = pin.text.offsetWidth;
          pin.height = pin.text.offsetHeight;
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
        const position = place(
          x,
          y,
          pin.width,
          pin.height,
          width,
          height,
          blocked,
          crowd > 0,
        );
        if (!position && !open) continue;
        const [dx, dy] = position ?? [
          Math.max(4 - x, Math.min(12, width - x - pin.width - 4)),
          Math.max(4 - y, Math.min(12, height - y - pin.height - 4)),
        ];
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
      endpoints.length = 0;
    },
  };
}
