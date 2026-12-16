import * as THREE from "three";
import { MapControls } from "three/examples/jsm/controls/MapControls.js";
import type { CampusFloor } from "../indoor-project/campus-link";
import type { CentralPath } from "./solve";
import { type SceneData, floorJourney, routePoint } from "./scene-data";
import type { ProjectStep } from "../indoor-project/navigation-steps";
import info from "./scene/scene.json";
import manifest from "./manifest.json";

const urls = import.meta.glob<string>("./scene/*.bin", {
  query: "?url&no-inline",
  import: "default",
  eager: true,
});
// Label tints also identify open destinations with no separate floor cell.
const labelColors = new Map(
  info.markers.map(({ floor, number, kind }) => [
    floor + "/" + number,
    info.colors[kind as keyof typeof info.colors],
  ]),
);
type Level = CampusFloor | "campus";
type State = "outline" | "loading" | "ready" | "failed" | "unavailable";
type Point = [number, number, number];

function createMesh(data: SceneData) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
  g.setAttribute("color", new THREE.BufferAttribute(data.colors, 3, true));
  g.setIndex(new THREE.BufferAttribute(data.indices, 1));
  g.computeBoundingBox();
  // The exported RGB bytes are already display colours.
  const mat = new THREE.ShaderMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    vertexShader: `varying vec3 tint;
    void main(){tint=color;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader: `varying vec3 tint;
    void main(){gl_FragColor=vec4(tint,1.0);}`,
  });

  function mode(steps: boolean) {
    g.clearGroups();
    const hasSteps = data.solidEnd < data.indices.length;
    if (steps && hasSteps) {
      g.addGroup(0, data.common, 0);
      g.addGroup(data.solidEnd, data.indices.length - data.solidEnd, 0);
    } else g.addGroup(0, data.solidEnd, 0);
  }
  mode(false);
  // Groups are applied by WebGLRenderer for a material array.
  const object = new THREE.Mesh(g, [mat]);
  return {
    object,
    labels: data.labels,
    mode,
    dispose() {
      g.dispose();
      mat.dispose();
    },
  };
}
type Drawing = ReturnType<typeof createMesh>;

export function createCampusView(
  host: HTMLElement,
  initial: CampusFloor,
  notify: (state: State) => void,
  select: (room: string) => void,
  onBuilding: (id: string) => void,
) {
  if (info.graph !== manifest.graph) throw new Error("Campus graph changed");
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  const canvas = renderer.domElement;
  const overlay = document.createElement("canvas");
  const ctx = overlay.getContext("2d")!;
  canvas.setAttribute("aria-label", "3D campus map");
  overlay.setAttribute("aria-hidden", "true");
  overlay.style.pointerEvents = "none";
  const liftLayer = document.createElement("div");
  liftLayer.className = "scene-lifts";
  host.append(canvas, liftLayer, overlay);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 3000);
  const controls = new MapControls(camera, canvas);
  controls.zoomToCursor = true;
  controls.minPolarAngle = 0.08;
  controls.maxPolarAngle = 1.2;
  controls.enableDamping = false;
  const scene = new THREE.Scene();
  let w = 0,
    h = 0,
    frame = 0,
    disposed = false,
    level = initial,
    steps = false;
  let shell: Drawing | undefined, active: Drawing | undefined;
  let firstFrame = 0,
    worker: Worker | undefined,
    shown = false;
  let route: CentralPath | undefined,
    journey: ReturnType<typeof floorJourney> | undefined;
  let selected: { number: string; anchor: Point } | undefined;
  let step: ProjectStep | undefined;
  let building: string | undefined;
  function anchor() {
    const label = active?.labels.find(([n]) => n === selected?.number);
    return label
      ? ([label[1] / 1000, label[2] / 1000, label[3] / 1000] as Point)
      : selected?.anchor;
  }
  const cache = new Map<CampusFloor, Drawing>();
  let hits: { x: number; y: number; text: string; point: Point }[] = [];
  const project = (p: Point) => {
    const v = new THREE.Vector3(...p).project(camera);
    return [((v.x + 1) * w) / 2, ((1 - v.y) * h) / 2];
  };
  const mid = new THREE.Vector3();
  let reveal = false;
  let plan = false;
  let fitScale = 1;
  let hovered = false;
  function drawText(text: string, x: number, y: number, major: boolean) {
    ctx.font = major ? "600 12px system-ui" : "600 11px system-ui";
    const width = ctx.measureText(text).width + 14;
    ctx.fillStyle = major
      ? "rgba(255,255,255,.94)"
      : (labelColors.get(level + "/" + text) ?? "rgba(255,255,255,.82)");
    ctx.beginPath();
    ctx.roundRect(x - width / 2, y - 10, width, 20, 6);
    ctx.fill();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#203f49";
    ctx.fillText(text, x, y);
  }
  function liftButtons(floor: CampusFloor) {
    liftLayer.replaceChildren();
    return info.floors[floor].lifts.map((lift) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "scene-lift";
      const caption = lift.name + (lift.uncertain ? " · Check service" : "");
      button.setAttribute("aria-label", caption);
      button.setAttribute("aria-expanded", "false");
      button.dataset.uncertain = String(lift.uncertain);
      button.textContent = "↑↓";
      const detail = document.createElement("span");
      detail.textContent = caption;
      button.append(detail);
      button.addEventListener("click", () => {
        button.focus({ preventScroll: true });
        button.setAttribute(
          "aria-expanded",
          String(button.getAttribute("aria-expanded") !== "true"),
        );
      });
      button.addEventListener("blur", () =>
        button.setAttribute("aria-expanded", "false"),
      );
      button.addEventListener("keydown", (e) => {
        if (e.key === "Escape") button.setAttribute("aria-expanded", "false");
      });
      button.hidden = true;
      liftLayer.append(button);
      return {
        button,
        point: [lift.x / 1000, lift.y / 1000, lift.z / 1000] as Point,
      };
    });
  }
  let lifts = liftButtons(level);
  function paint() {
    if (!shell || disposed) return;
    shown = !!active && (plan || camera.zoom >= fitScale * 1.5);
    shell.object.visible = !shown;
    if (active) active.object.visible = shown;
    const current = shown && active ? active : shell;
    host.dataset.layer = shown ? "interior" : "outline";
    renderer.render(scene, camera);
    ctx.clearRect(0, 0, w, h);
    hits = [];
    // Keep lifts visible one zoom earlier than the room numbers. The
    // graph locations are door-side lobbies, not physical shaft volumes.
    const liftPositions: number[][] = [];
    for (const { button, point } of lifts) {
      const [a, b] = project(point);
      button.hidden =
        !shown ||
        camera.zoom < Math.min(3, Math.min(w, h) / 115) ||
        a < 14 ||
        b < 14 ||
        a > w - 14 ||
        b > h - 14;
      if (button.hidden) continue;
      button.style.transform =
        "translate(" + Math.round(a - 14) + "px," + Math.round(b - 14) + "px)";
      button.style.setProperty(
        "--shift",
        Math.max(0, Math.min(w - 180, a - 90)) - a + 14 + "px",
      );
      button.classList.toggle("below", b < 60);
      liftPositions.push([a, b]);
    }
    if (!shown || camera.zoom >= Math.min(7, Math.min(w, h) / 80)) {
      for (const [n, x, y, z] of current.labels) {
        const point: Point = [x / 1000, y / 1000, z / 1000];
        const [a, b] = project(point);
        if (a < 15 || a > w - 15 || b < 8 || b > h - 8) continue;
        // At phone scale two neighbouring buildings can project onto the
        // same row. Move a callout by at most one row and keep its real
        // anchor for zoom. Place numbers keep their floor anchors.
        const nearTools = w < 768 && b > h - 438 && b < h - 176;
        const left = shown
          ? a
          : Math.max(46, Math.min(w - (nearTools ? 107 : 46), a));
        const besideLift =
          shown &&
          liftPositions.some(
            ([x, y]) => Math.abs(x - left) < 49 && Math.abs(y - b) < 26,
          );
        // At close range, give adjacent door and reception numbers a
        // second row with a leader instead of losing the later one.
        const roomRows = besideLift ? [b - 30, b + 30] : [b];
        if (!besideLift && camera.zoom >= 16) roomRows.push(b + 27, b - 27);
        const row = (shown ? roomRows : [b, b - 29, b + 29]).find(
          (v) =>
            v >= 8 &&
            v <= h - 8 &&
            !liftPositions.some(
              ([x, y]) => Math.abs(x - left) < 49 && Math.abs(y - v) < 26,
            ) &&
            !hits.some(
              (t) =>
                Math.abs(t.x - left) < (shown ? 68 : 92) &&
                Math.abs(t.y - v) < (shown ? 23 : 28),
            ),
        );
        if (row === undefined) continue;
        if (row !== b || left !== a) {
          ctx.beginPath();
          ctx.moveTo(a, b);
          ctx.lineTo(left, row);
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = "#496574";
          ctx.stroke();
        }
        drawText(shown ? n : "Building " + n, left, row, !shown);
        hits.push({ x: left, y: row, text: n, point });
      }
    }
    // Captions never enter the hit list, search or route directory.
    if (shown && camera.zoom >= Math.min(6, Math.min(w, h) / 80)) {
      for (const note of info.floors[level].notes) {
        const cutaway = note.type === "cutaway";
        const [a, b] = project([note.x / 1000, note.y / 1000, note.z / 1000]);
        const radius = cutaway ? 76 : 32;
        if (a < radius || a > w - radius) continue;
        const row = (cutaway ? [b, b - 23, b + 23] : [b, b - 24, b + 24]).find(
          (v) =>
            v >= 12 &&
            v <= h - 12 &&
            !hits.some(
              (t) => Math.abs(t.x - a) < radius + 32 && Math.abs(t.y - v) < 24,
            ) &&
            !liftPositions.some(
              ([x, y]) => Math.abs(x - a) < radius + 19 && Math.abs(y - v) < 27,
            ),
        );
        if (row !== undefined) drawText(note.text, a, row, false);
      }
    }
    if (shown && selected) {
      const [x, y] = project(anchor()!);
      ctx.strokeStyle = "#00629d";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(x - 35, y - 13, 70, 26, 8);
      ctx.stroke();
      drawText(selected.number, x, y, true);
    }
    if (journey && shown) {
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      for (const segment of journey.segments)
        segment.forEach((p, i) => {
          const [a, b] = project(p);
          if (i === 0) ctx.moveTo(a, b);
          else ctx.lineTo(a, b);
        });
      ctx.lineWidth = 6;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = "#073bb9";
      ctx.stroke();
      if (step?.pointsFeet.length) {
        ctx.beginPath();
        for (const point of step.pointsFeet) {
          const [x, y] = project(routePoint(point, level));
          ctx.lineTo(x, y);
        }
        ctx.lineWidth = 6;
        ctx.strokeStyle = "#0088eb";
        ctx.stroke();
        const [x, y] = project(routePoint(step.pointsFeet[0], level));
        ctx.beginPath();
        ctx.arc(x, y, 15, 0, Math.PI * 2);
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      for (const stop of journey.stops) {
        const [x, y] = project(stop.point);
        if (stop.label.length > 1) {
          drawText(stop.label, x, y, true);
          continue;
        }
        ctx.beginPath();
        ctx.arc(x, y, 11, 0, Math.PI * 2);
        ctx.fillStyle = stop.label === "A" ? "#00665b" : "#9c3155";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#fff";
        ctx.stroke();
        ctx.font = "700 12px system-ui";
        ctx.fillStyle = "#fff";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(stop.label, x, y);
      }
    }
  }
  function change() {
    if (disposed || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      paint();
    });
  }
  function focus(target: THREE.Vector3, scale: number) {
    camera.position.sub(controls.target).add(target);
    controls.target.copy(target);
    camera.zoom = Math.min(controls.maxZoom, Math.max(controls.minZoom, scale));
    camera.updateProjectionMatrix();
    controls.update();
    change();
  }
  function fit() {
    if (!shell) return;
    const bounds = shell.object.geometry.boundingBox!;
    bounds.getCenter(mid);
    // Present the long campus axis across a desktop and down a phone.
    const width = w >= 768 ? w - 374 : w;
    const height = w >= 768 ? h : h - 246;
    const landscape = width > height * 1.1;
    const angle = landscape ? -1.19 : -0.16;
    camera.position
      .copy(mid)
      .add(
        new THREE.Vector3(650 * Math.sin(angle), 680, 650 * Math.cos(angle)),
      );
    controls.target.copy(mid);
    controls.update();
    camera.lookAt(mid);
    camera.updateMatrixWorld();
    const screen = new THREE.Box3();
    const attr = shell.object.geometry.getAttribute("position");
    const pos = new THREE.Vector3();
    for (let i = 0; i < attr.count; i++)
      screen.expandByPoint(
        pos
          .fromBufferAttribute(attr, i)
          .applyMatrix4(camera.matrixWorldInverse),
      );
    const span = screen.getSize(new THREE.Vector3());
    fitScale = Math.min((width - 68) / span.x, (height - 70) / span.y) * 0.91;
    fitScale = Math.max(0.15, fitScale);
    controls.minZoom = fitScale * 0.75;
    controls.maxZoom = Math.max(42, fitScale * 24);
    focus(mid, fitScale);
  }
  let bottomInset = 0;
  const topInset = 112; // Mode switch and level picker on a phone.
  function frameMap() {
    if (!w || !h) return;
    // Keep camera projection, canvas labels and ray picks in the same frame.
    const shift =
      bottomInset > 0 ? Math.max(70, (bottomInset - topInset) / 2) : 24;
    camera.setViewOffset(w, h, w >= 768 ? -178 : 0, w >= 768 ? 0 : shift, w, h);
    camera.updateProjectionMatrix();
    change();
  }
  function resize() {
    const old = w;
    w = host.clientWidth;
    h = host.clientHeight;
    if (!w || !h) return;
    const scale = Math.min(window.devicePixelRatio, 2);
    renderer.setPixelRatio(scale);
    renderer.setSize(w, h, false);
    overlay.width = w * scale;
    overlay.height = h * scale;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    camera.left = -w / 2;
    camera.right = w / 2;
    camera.top = h / 2;
    camera.bottom = -h / 2;
    frameMap();
    if (
      old &&
      (!shown || (plan && camera.zoom <= fitScale * 1.01)) &&
      !journey &&
      !reveal &&
      camera.zoom < fitScale * 1.5
    )
      fit();
    change();
  }
  function focusJourney() {
    journey = route ? floorJourney(route, level) : undefined;
    if (!shell || !journey) {
      change();
      return;
    }
    const points = [
      ...journey.segments.flat(),
      ...journey.stops.map((s) => s.point),
    ].map((p) => new THREE.Vector3(...p));
    if (points.length === 0) {
      change();
      return;
    }
    const box = new THREE.Box3().setFromPoints(points),
      span = box.getSize(new THREE.Vector3()).length();
    const available = w < 768 ? Math.max(150, h - bottomInset - topInset) : h;
    focus(
      box.getCenter(new THREE.Vector3()),
      Math.max(
        fitScale * 1.65,
        (Math.min(w, available) * 0.72) / Math.max(24, span),
      ),
    );
  }
  function focusSelection() {
    if (!shell) return;
    if (selected) {
      focus(
        new THREE.Vector3(...anchor()!),
        Math.max(fitScale * 3, Math.min(w, h) / 25, 16),
      );
    } else if (building) {
      const label = shell.labels.find(([id]) => id === building);
      if (label)
        focus(
          new THREE.Vector3(label[1] / 1000, 2, label[3] / 1000),
          Math.max(fitScale * 2.2, Math.min(w, h) / 75),
        );
    } else if (step?.pointsFeet.length) {
      const points = step.pointsFeet.map(
        (p) => new THREE.Vector3(...routePoint(p, level)),
      );
      const box = new THREE.Box3().setFromPoints(points);
      focus(
        box.getCenter(new THREE.Vector3()),
        Math.max(
          fitScale * 1.75,
          (Math.min(w, h) * 0.65) /
            Math.max(18, box.getSize(new THREE.Vector3()).length()),
        ),
      );
    }
  }
  function showDrawing(d: Drawing) {
    active = d;
    d.mode(steps);
    scene.add(d.object);
    if (reveal && !journey?.segments.length && !journey?.stops.length) {
      const box = d.object.geometry.boundingBox!;
      const t = controls.target;
      if (
        camera.zoom < fitScale * 1.5 ||
        t.x < box.min.x ||
        t.x > box.max.x ||
        t.z < box.min.z ||
        t.z > box.max.z
      ) {
        const span = box.getSize(new THREE.Vector3()).length();
        focus(
          box.getCenter(new THREE.Vector3()),
          Math.max(fitScale * 1.55, (Math.min(w, h) * 0.83) / span),
        );
      }
    }
    if (route) focusJourney();
    focusSelection();
    reveal = false;
    // Warm vertex/index buffers without ever showing both layers on screen.
    const target = new THREE.WebGLRenderTarget(1, 1);
    shell!.object.visible = false;
    d.object.visible = true;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    target.dispose();
    paint();
    notify("ready");
  }
  function load(id: Level) {
    worker?.terminate();
    const next = new Worker(new URL("scene.worker.ts", import.meta.url), {
      type: "module",
    });
    worker = next;
    const fail = () => {
      if (next !== worker || disposed) return;
      next.terminate();
      notify("failed");
    };
    next.addEventListener("error", fail);
    next.addEventListener(
      "message",
      ({ data }: MessageEvent<SceneData | null>) => {
        if (next !== worker || disposed) return;
        if (!data) {
          fail();
          return;
        }
        next.terminate();
        const drawing = createMesh(data);
        if (id === "campus") {
          shell = drawing;
          scene.add(drawing.object);
          fit();
          paint();
          // Wait for a real frame before beginning the floor download, even when
          // both binaries and the module are already in the HTTP cache.
          firstFrame = requestAnimationFrame(() => {
            firstFrame = requestAnimationFrame(() => {
              if (!disposed) {
                firstFrame = 0;
                notify("loading");
                load(level);
              }
            });
          });
        } else {
          if (cache.size >= 2) {
            const victim = cache.keys().next().value!;
            cache.get(victim)!.dispose();
            cache.delete(victim);
          }
          cache.set(id, drawing);
          showDrawing(drawing);
        }
      },
    );
    next.postMessage({
      url: new URL(urls["./scene/" + id + ".bin"], location.href).href,
      hash: id === "campus" ? info.outline : info.floors[id].hash,
    });
  }
  function setFloor(id: CampusFloor) {
    selected = undefined;
    building = undefined;
    step = undefined;
    level = id;
    lifts = liftButtons(level);
    reveal = true;
    if (!shell || firstFrame) return;

    worker?.terminate();
    worker = undefined;
    if (active) scene.remove(active.object);
    active = undefined;
    focusJourney();
    const cached = cache.get(id);
    if (cached) showDrawing(cached);
    else {
      paint();
      notify("loading");
      load(id);
    }
  }
  let down = [0, 0];
  const start = (e: PointerEvent) => {
    down = [e.clientX, e.clientY];
  };
  function click(e: MouseEvent) {
    if (Math.hypot(down[0] - e.clientX, down[1] - e.clientY) > 5) return;
    const hit = hits.find(
      (t) =>
        Math.abs(t.x - e.offsetX) < (shown ? 32 : 45) &&
        Math.abs(t.y - e.offsetY) < 14,
    );
    if (hit && shown) select(hit.text);
    if (shown) return;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(
      new THREE.Vector2((e.offsetX / w) * 2 - 1, 1 - (e.offsetY / h) * 2),
      camera,
    );
    const point = hit
      ? new THREE.Vector3(...hit.point)
      : shell && ray.intersectObject(shell.object)[0]?.point;
    if (point) {
      if (hit) onBuilding(hit.text);
      reveal = false;
      point.y = 2;
      focus(point, Math.max(fitScale * 2.2, Math.min(w, h) / 75));
    }
  }
  function pointer(e: PointerEvent) {
    const on = hits.some(
      (t) =>
        Math.abs(t.x - e.offsetX) < (shown ? 32 : 45) &&
        Math.abs(t.y - e.offsetY) < 14,
    );
    if (on !== hovered) {
      canvas.style.cursor = on ? "pointer" : "grab";
      hovered = on;
    }
  }
  resize();
  const watcher = new ResizeObserver(resize);
  watcher.observe(host);
  controls.addEventListener("change", change);
  canvas.addEventListener("pointerdown", start);
  canvas.addEventListener("click", click);
  canvas.addEventListener("pointermove", pointer);
  notify("outline");
  load("campus");
  return {
    setSheetHeight(height: number) {
      if (height === bottomInset) return;
      bottomInset = height;
      frameMap();
      if (route && !step) focusJourney();
    },
    setPlan(value: boolean) {
      if (plan === value) return;
      plan = value;
      canvas.setAttribute(
        "aria-label",
        plan ? "Simple 2D campus map" : "3D campus map",
      );
      controls.enableRotate = !plan;
      // OrbitControls uses a small polar epsilon to avoid its pole singularity.
      controls.minPolarAngle = plan ? 1e-6 : 0.08;
      controls.maxPolarAngle = plan ? 1e-6 : 1.2;
      if (!shell) return;
      if (camera.zoom <= fitScale * 1.01) {
        fit();
        return;
      }
      const offset = camera.position.clone().sub(controls.target);
      const angles = new THREE.Spherical().setFromVector3(offset);
      angles.phi = plan ? 1e-6 : 0.76;
      camera.position
        .copy(controls.target)
        .add(offset.setFromSpherical(angles));
      controls.update();
      change();
    },
    focusPlace(number: string, coordinates: number[]) {
      building = undefined;
      selected = { number, anchor: [coordinates[0], 1, coordinates[1]] };
      focusSelection();
    },

    focusBuilding(id: string) {
      selected = undefined;
      building = id;
      focusSelection();
    },
    focusStep(value?: ProjectStep) {
      step = value;
      if (value) focusSelection();
      else focusJourney();
    },
    fit() {
      building = undefined;
      step = undefined;
      selected = undefined;
      reveal = false;
      fit();
    },
    setFloor,
    zoom(factor: number) {
      reveal = false;
      focus(controls.target, camera.zoom * factor);
    },
    tilt(delta: number) {
      const from = camera.position.clone().sub(controls.target);
      const spherical = new THREE.Spherical().setFromVector3(from);
      spherical.phi = Math.max(
        controls.minPolarAngle,
        Math.min(controls.maxPolarAngle, spherical.phi + delta),
      );
      camera.position
        .copy(controls.target)
        .add(from.setFromSpherical(spherical));
      controls.update();
      change();
    },
    setSteps(value: boolean) {
      steps = value;
      active?.mode(value);
      change();
    },
    setRoute(value: CentralPath | undefined) {
      selected = undefined;
      building = undefined;
      step = undefined;
      route = value;
      focusJourney();
    },
    retry() {
      if (shell) setFloor(level);
      else {
        notify("outline");
        load("campus");
      }
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      cancelAnimationFrame(firstFrame);
      watcher.disconnect();
      worker?.terminate();
      controls.dispose();
      shell?.dispose();
      for (const d of cache.values()) d.dispose();
      renderer.dispose();
      canvas.remove();
      overlay.remove();
      liftLayer.remove();
    },
  };
}
export type CampusView = ReturnType<typeof createCampusView>;
export type SceneStatus = State;
