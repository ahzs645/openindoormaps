const $ = (id) => document.getElementById(id);
const { places, rooms, stats } = data;
let { coords, links } = data;
const { route } = hallwayRouter(data);
const plan = $("plan"),
  ctx = plan.getContext("2d"),
  bld = $("building"),
  level = $("floor");
const num = (x) => x.toLocaleString("en-CA");
const pick = (n) => places.findIndex((p) => p[0] === n);
const uniqueCodes = new Set(),
  duplicates = new Set();
for (const [code] of places) {
  if (uniqueCodes.has(code)) duplicates.add(code);
  uniqueCodes.add(code);
}
const label = (i) =>
  places[i][0] +
  " · " +
  places[i][1] +
  (duplicates.has(places[i][0]) ? " · " + places[i][9].slice(-8) : "");
const floorLabel = (i) =>
  roomFloor(i) === places[i][3]
    ? "Floor " + places[i][3]
    : "Directory " + places[i][3] + " · Plan " + roomFloor(i);
const meters = (d) => (d >= 100 ? d.toFixed(0) : d.toFixed(1)) + " m";
let src = pick("03-014"),
  dst = pick("03-2068"),
  modern = true,
  journey = null,
  step = 0,
  view,
  selected = -1;
const names = [
  "CJMH",
  "Research Lab",
  "Library",
  "Conference",
  "Agora",
  "Teaching Lab",
  "Medical",
  "Teaching & Learning",
];
bld.add(new Option("All buildings", ""));
for (let n = 3; n <= 10; n++) {
  const b = ("0" + n).slice(-2);
  bld.add(new Option(b + " · " + names[n - 3], b));
}
const levels = [...new Set(coords.map((c) => c[2]))].sort((a, b) => +a - +b);
for (const f of levels) level.add(new Option("Floor " + f, f));
const path = (rings) => {
  const p = new Path2D();
  for (const ring of rings) {
    ring.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
    p.closePath();
  }
  return p;
};
const shapes = rooms
  .map(([floor, idx, hall, rings]) => {
    const pts = rings.flat(),
      xs = pts.map((q) => q[0]),
      ys = pts.map((q) => q[1]);
    const a = Math.min(...xs),
      b = Math.max(...xs),
      c = Math.min(...ys),
      d = Math.max(...ys);
    return {
      floor,
      idx,
      hall,
      path: path(rings),
      box: [
        [a, c],
        [b, d],
      ],
      x: (a + b) / 2,
      y: (c + d) / 2,
      w: b - a,
      h: d - c,
    };
  })
  .sort((a, b) => b.hall - a.hall || b.w * b.h - a.w * a.h);
const lineCache = (coords, links) =>
  links.map(([i, j, k, g, m, mid]) => ({
    f: coords[i][2],
    g,
    line: coords[i][2] === coords[j][2] ? [coords[i], ...mid, coords[j]] : [],
  }));
const linesNow = lineCache(data.coords, data.links),
  linesBefore = lineCache(data.previous.coords, data.previous.links);
const linesFirst = lineCache(data.initial.coords, data.initial.links);
let traces = linesNow;
const assisted = () => modern && $("access").checked;
function status(i) {
  const t = places[i];
  if (!modern) return t[6];
  if (t[7] === "Campus") return "Direct";
  if (t[11] === "Campus") return "Access check";
  return t[11] === "No stop" ? t[14] : t[11];
}
function note(el, text, kind = "info") {
  const n = document.createElement("p");
  n.className = kind;
  n.textContent = text;
  el.append(n);
  return n;
}
function locate(i) {
  const r = shapes.find((s) => s.idx === i);
  bld.value = places[i][2];
  level.value = roomFloor(i);
  step = -1;
  controls();
  if (r)
    fitPoints([
      [r.x - r.w * 0.65, r.y - r.h * 0.65],
      [r.x + r.w * 0.65, r.y + r.h * 0.65],
    ]);
  else fitBuilding();
  focusRoom(i);
}
const btn = (text, action) => {
  const b = document.createElement("button");
  b.textContent = text;
  b.onclick = action;
  return b;
};
function explain(title, detail) {
  $("context").replaceChildren(document.createTextNode(title));
  const t = document.createElement("small");
  t.textContent = detail;
  $("context").append(t);
}
function focusRoom(i) {
  selected = i;
  const p = places[i];
  explain(label(i), status(i) + " · Building " + p[2] + " · " + floorLabel(i));
  for (const [t, v] of [
    ["Start here", true],
    ["Go here", false],
  ])
    $("context").append(
      btn(t, () => {
        if (v) src = i;
        else dst = i;
        update();
      }),
    );
  render();
}
function closeMenus() {
  for (const id of ["origins", "destinations"]) $(id).replaceChildren();
}
function value(i) {
  return matchMedia("(max-width:770px)").matches ? places[i][0] : label(i);
}
function syncFields() {
  for (const [input, i] of [
    [$("origin"), src],
    [$("destination"), dst],
  ]) {
    input.value = value(i);
    input.title = label(i);
    input.setAttribute("aria-description", label(i));
  }
}
function search(id, first) {
  const input = $(id),
    menu = $(id + "s");
  const run = (all = false) => {
    closeMenus();
    const val = all === true ? "" : input.value.trim().toLowerCase();
    const exact = [],
      partial = [];
    places.forEach((p, i) => {
      if (
        p[0].toLowerCase() === val ||
        (val.length >= 8 && p[9].toLowerCase().endsWith(val))
      )
        exact.push(i);
      else if ((p[0] + " " + p[1]).toLowerCase().includes(val)) partial.push(i);
    });
    for (const i of [...exact, ...partial].slice(0, 50)) {
      const p = places[i],
        b = btn(label(i), () => {
          if (first) src = i;
          else dst = i;
          closeMenus();
          update();
        });
      const desc = document.createElement("small");
      desc.textContent =
        "Building " + p[2] + " · " + floorLabel(i) + " · " + status(i);
      b.append(desc);
      menu.append(b);
    }
    if (!menu.childElementCount) {
      const m = document.createElement("button");
      m.textContent = "No matching entry";
      m.disabled = true;
      menu.append(m);
    }
  };
  input.onfocus = () => {
    input.select();
    run(true);
  };
  input.oninput = run;
  input.onkeydown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      menu.querySelector("button:not(:disabled)")?.click();
      input.blur();
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      menu.querySelector("button")?.focus();
    }
    if (e.key === "Escape") {
      closeMenus();
      input.value = value(first ? src : dst);
      input.blur();
    }
  };
  menu.onkeydown = (e) => {
    if (e.key === "ArrowDown") e.target.nextElementSibling?.focus();
    if (e.key === "ArrowUp") e.target.previousElementSibling?.focus();
    if (e.key === "Escape") closeMenus();
  };
}
search("origin", true);
search("destination", false);
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest(".field")) {
    closeMenus();
    syncFields();
  }
});
function fitPoints(ps, limited = true) {
  if (!ps.length) return;
  const x = ps.map((p) => p[0]),
    y = ps.map((p) => p[1]);
  const a = Math.min(...x),
    b = Math.max(...x),
    c = Math.min(...y),
    d = Math.max(...y);
  const scale = Math.min(
    (plan.clientWidth - 104) / (Math.max(b - a, limited ? 28 : 1) + 6),
    (plan.clientHeight - 106) / (Math.max(d - c, limited ? 33 : 1) + 6),
  );
  view = { x: (a + b) / 2, y: (c + d) / 2, s: Math.max(0.04, scale) };
  render();
}
function roomFloor(i) {
  return shapes.find((s) => s.idx === i)?.floor ?? places[i][3];
}
function fitBuilding() {
  const ps = shapes
    .filter(
      (s) =>
        s.floor === level.value &&
        (!bld.value || (s.idx >= 0 && places[s.idx][2] === bld.value)),
    )
    .flatMap((s) => s.box);
  if (ps.length) fitPoints(ps, false);
  else
    fitPoints(
      coords.filter((p) => p[2] === level.value),
      false,
    );
}
function browse(byBuilding = false) {
  selected = -1;
  step = -1;
  if (
    byBuilding &&
    bld.value &&
    !shapes.some(
      (r) =>
        r.floor === level.value && r.idx >= 0 && places[r.idx][2] === bld.value,
    )
  ) {
    level.value =
      levels.find((f) =>
        shapes.some(
          (r) => r.floor === f && r.idx >= 0 && places[r.idx][2] === bld.value,
        ),
      ) || levels[0];
  }
  if (
    !byBuilding &&
    bld.value &&
    !shapes.some(
      (r) =>
        r.floor === level.value && r.idx >= 0 && places[r.idx][2] === bld.value,
    )
  )
    bld.value = "";
  explain(
    (bld.value ? "Building " + bld.value : "Campus") +
      " · Floor " +
      level.value,
    "Drag to pan. Select a room or fit the route to return to the trip.",
  );
  controls();
  fitBuilding();
}
bld.onchange = () => browse(true);
level.onchange = () => browse();
function controls() {
  $("prev").disabled = !journey || step <= 0;
  $("next").disabled = !journey || step === journey.legs.length - 1;
  $("routeFit").disabled = !journey;
  Array.from($("legs").children).forEach((el, i) =>
    el.classList.toggle("active", step === i),
  );
}
function legText(l) {
  return l.transfer
    ? l.transfer.name + " to floor " + l.transfer.level
    : "Arrive at " + places[dst][0];
}
function choose(i) {
  if (!journey) return;
  step = i;
  selected = -1;
  const leg = journey.legs[i];
  level.value = leg.floor;
  bld.value = "";
  const end = legText(leg);
  explain(
    (i ? "Continue on floor " + leg.floor : "Start at " + places[src][0]) +
      " · " +
      meters(leg.walk),
    end +
      (leg.doors
        ? " · " + leg.doors + " mapped door" + (leg.doors === 1 ? "" : "s")
        : ""),
  );
  controls();
  fitPoints([
    coords[leg.start],
    coords[leg.end],
    ...leg.parts.flatMap((p) => p.points),
  ]);
  const item = $("legs").children[i];
  if (item && $("legs").scrollWidth > $("legs").clientWidth)
    $("legs").scrollLeft = item.offsetLeft - $("legs").children[0].offsetLeft;
}
function getAreas(trip) {
  if (trip.kind !== "model") return [];
  const keys = new Set(trip.edges.flatMap((e) => data.links[e.id][8] || []));
  keys.delete(places[src][9]);
  keys.delete(places[dst][9]);
  return Array.from(keys, (k) => data.ownerNames[k] || "Unlabelled room");
}
function update() {
  $("fast").disabled = $("access").disabled = !modern;
  journey = route(src, dst, modern, assisted(), $("fast").checked);
  const shown =
    journey?.kind === "initial"
      ? data.initial
      : !modern || journey?.kind === "previous"
        ? data.previous
        : data;
  coords = shown.coords;
  links = shown.links;
  traces =
    shown === data
      ? linesNow
      : shown === data.initial
        ? linesFirst
        : linesBefore;
  closeMenus();
  $("tip").textContent = "";
  selected = -1;
  syncFields();
  $("new").classList.toggle("on", modern);
  $("old").classList.toggle("on", !modern);
  $("new").setAttribute("aria-pressed", modern);
  $("old").setAttribute("aria-pressed", !modern);

  $("facts").textContent =
    num(!modern ? stats.before : assisted() ? stats.model : stats.direct) +
    " campus destinations  ·  " +
    num(
      !modern
        ? stats.previousTrips
        : assisted()
          ? stats.modelTrips
          : stats.directTrips,
    ) +
    " directional trips";
  $("description").textContent =
    "Across eight buildings, " +
    num(stats.direct) +
    " destinations connect without passing through another ordinary room. A further " +
    (stats.model - stats.direct) +
    " have an optional route that needs an access check. The other " +
    (stats.entries - stats.model) +
    " lack a campus connection.";
  const summary = $("summary"),
    legs = $("legs");
  legs.replaceChildren();
  summary.replaceChildren();
  if (!journey) {
    const possible =
      modern && !assisted() && route(src, dst, true, true, false);
    const missing = [src, dst].filter(
      (i) => places[i][modern ? (assisted() ? 10 : 5) : 4] < 0,
    );
    const i =
      missing[0] ??
      [dst, src].find((x) => places[x][modern ? 11 : 6] !== "Campus") ??
      dst;
    const h = document.createElement("b");
    h.className = "empty";
    summary.append(h);
    h.textContent =
      src === dst
        ? "Choose two different entries"
        : possible
          ? "Room access required"
          : missing.length
            ? "No connected hallway stop"
            : "Separate route networks";
    if (src === dst) note(summary, "Change either destination.");
    else if (possible) {
      const text = getAreas(possible);
      const detail = note(
        summary,
        (text.length ? "Check access to " + text.join(", ") + ". " : "") +
          "This route uses the additional model layer. Confirm access before entering.",
        "advice",
      );
      detail.append(
        btn("Review model route", () => {
          $("access").checked = true;
          update();
        }),
      );
    } else if (!modern) {
      note(summary, "This pair has no previous route.");
      summary.append(
        btn("Show revised map", () => {
          modern = true;
          update();
        }),
      );
    } else {
      for (const id of [src, dst])
        if (places[id][11] !== "Campus") {
          const t = places[id];
          note(summary, t[0] + " · " + t[14] + ". " + t[15]);
          summary.append(btn("Locate " + t[0], () => locate(id)));
        }
    }
    locate(i);
    return;
  }
  const title = document.createElement("div");
  title.className = "row";
  const n = document.createElement("strong");
  n.textContent = meters(journey.distance);
  title.append(n);
  if (modern && !route(src, dst, false)) {
    const tag = document.createElement("span");
    tag.className = "badge";
    tag.textContent = "New connection";
    title.append(tag);
  }
  summary.append(title);
  const msg = document.createElement("p");
  msg.className = "muted";
  const transfers = journey.legs.length - 1;
  msg.textContent =
    journey.distance < 0.001
      ? "Both entries share this hallway stop."
      : (transfers
          ? transfers + " floor change" + (transfers === 1 ? "" : "s")
          : "Same floor") +
        (journey.added
          ? " · " +
            journey.added +
            " new link" +
            (journey.added === 1 ? "" : "s")
          : "");
  summary.append(msg);
  if (journey.kind === "model") {
    const names = getAreas(journey);
    note(
      summary,
      "Amber sections need an access check." +
        (names.length
          ? " Confirm permission for " + names.join(", ") + "."
          : " Verify the route on site."),
      "advice",
    );
  } else if (modern && ["previous", "initial"].includes(journey.kind)) {
    const revised = route(src, dst, true, false, false);
    note(
      summary,
      "Using the shorter " +
        (journey.kind === "initial" ? "original" : "previous") +
        " path. The latest centreline adds " +
        (revised.distance - journey.distance).toFixed(2) +
        " m.",
    );
  }
  if (modern) {
    const info = [src, dst]
      .map((id) => [
        places[id][0],
        places[id][journey.kind === "model" ? 12 : 8],
      ])
      .filter(([name, kind]) =>
        [
          "Model arrival",
          "Landing only",
          "Local model arrival",
          "Outside door only. Stair disabled.",
          "Existing landing",
        ].includes(kind),
      );
    if (info.length)
      note(summary, info.map(([n, q]) => n + " · " + q).join(" / "));
  }
  journey.legs.forEach((leg, i) => {
    const b = btn("", () => choose(i));
    b.className = "leg";
    const n = document.createElement("i");
    n.textContent = i + 1;
    const t = document.createElement("span");
    t.textContent = "Floor " + leg.floor + " · " + meters(leg.walk);
    const d = document.createElement("small");
    d.textContent = legText(leg);
    t.append(d);
    b.append(n, t);
    legs.append(b);
  });
  choose(0);
}
$("swap").onclick = () => {
  [src, dst] = [dst, src];
  update();
};
function compare(useNew) {
  if (modern === useNew) return;
  const hadJourney = Boolean(journey),
    lastStep = step,
    previousFloor = level.value,
    previousBuilding = bld.value,
    camera = { ...view };
  modern = useNew;
  update();
  if (!journey || (lastStep === -1 && hadJourney)) {
    bld.value = previousBuilding;
    level.value = previousFloor;
    browse();
  } else if (journey) {
    const same =
      journey.legs[lastStep]?.floor === previousFloor
        ? lastStep
        : journey.legs.findIndex((t) => t.floor === previousFloor);
    if (same !== -1) choose(same);
  }
  if (
    level.value === previousFloor &&
    (hadJourney || !journey || previousBuilding === "")
  ) {
    view = camera;
    render();
  }
}
$("fast").onchange = $("access").onchange = () => {
  const previousStep = step;
  update();
  if (previousStep >= 0 && journey?.legs[previousStep]) choose(previousStep);
};
$("new").onclick = () => compare(true);
$("old").onclick = () => compare(false);
$("routeFit").onclick = () => choose(Math.max(step, 0));
$("prev").onclick = () => choose(step - 1);
$("next").onclick = () => choose(step + 1);
$("fit").onclick = () => browse();
$("show").onchange = () => render();
for (const [s, t, name] of [
  ["03-014", "03-2068", "Building 03"],
  ["10-3032", "10-3034", "Classrooms"],
  ["03-2068", "10-3032", "Across campus"],
  ["10-1001", "10-1504", "Level 1.25"],
  ["06-250", "06-250A", "New stops"],
  ["03-014", "03-2021", "New doorway"],
  ["03-014", "03-007", "Room access"],
  ["07-150", "09-222", "Shortest"],
]) {
  $("examples").append(
    btn(name, () => {
      src = pick(s);
      dst = pick(t);
      update();
    }),
  );
}
function screen([x, y]) {
  return [
    (x - view.x) * view.s + plan.clientWidth / 2,
    (y - view.y) * view.s + plan.clientHeight / 2,
  ];
}
function world([x, y]) {
  return [
    (x - plan.clientWidth / 2) / view.s + view.x,
    (y - plan.clientHeight / 2) / view.s + view.y,
  ];
}
function render() {
  if (!view) return;
  const dpr = Math.min(devicePixelRatio || 1, 2),
    w = plan.clientWidth,
    h = plan.clientHeight,
    s = view.s;
  plan.width = w * dpr;
  plan.height = h * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.save();
  ctx.translate(w / 2 - view.x * s, h / 2 - view.y * s);
  ctx.scale(s, s);
  const f = level.value;
  const shown = shapes.filter((r) => r.floor === f);
  for (const r of shown) {
    const chosen = r.idx >= 0 && [src, dst, selected].includes(r.idx);
    ctx.fillStyle = chosen
      ? "#fae8ac"
      : r.hall
        ? "#f9faf4"
        : r.idx < 0
          ? "#e1e9e4"
          : "#d8e3dd";
    ctx.fill(r.path, "evenodd");
    ctx.strokeStyle = chosen ? "#af771a" : "#aebfb9";
    ctx.lineWidth = (chosen ? 1.3 : 0.65) / s;
    ctx.stroke(r.path);
  }
  const line = (pts, color, width) => {
    ctx.beginPath();
    for (const [i, [x, y]] of pts.entries()) {
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = width / s;
    ctx.stroke();
  };
  ctx.lineJoin = ctx.lineCap = "round";
  const leg = journey?.legs[step];
  if ($("show").checked) {
    ctx.beginPath();
    for (const [id, t] of traces.entries()) {
      if (
        traces === linesNow &&
        (id >= data.cut || data.hidden.includes(id) || data.links[id][7] === 10)
      )
        continue;
      if (t.f !== f || !t.line.length) continue;
      ctx.moveTo(t.line[0][0], t.line[0][1]);
      for (const p of t.line.slice(1)) ctx.lineTo(p[0], p[1]);
    }
    ctx.strokeStyle = "#71988f";
    ctx.lineWidth = Math.min(2.5, Math.max(1.25, s * 0.29)) / s;
    ctx.stroke();
    if (s > 2.2)
      for (const i of data.doors) {
        const p = coords[i];
        if (!p || p[2] !== f) continue;
        const [x, y] = screen(p);
        if (x <= 0 || x >= w || y <= 0 || y >= h) continue;
        ctx.beginPath();
        ctx.arc(p[0], p[1], Math.min(3.6, s * 0.79) / s, 0, 2 * Math.PI);
        ctx.fillStyle = "#1b655a";
        ctx.fill();
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 1 / s;
        ctx.stroke();
      }
  }
  if (leg?.floor === f) {
    const path = leg.parts.flatMap((p, i) =>
      i ? p.points.slice(1) : p.points,
    );
    if (path.length > 1) {
      const px = Math.min(9, Math.max(5.2, 5.2 + s * 0.48));
      line(path, "#ffffff", px + 4.2);
      line(path, "#0065cc", px + 1.4);
      line(path, "#0080ff", px);
      for (const part of leg.parts)
        if (part.conditional && part.points.length >= 2) {
          line(part.points, "#9b4606", px + 1.4);
          line(part.points, "#d76508", px);
        }
      const segments = [];
      let length = 0;
      for (let i = 1; i < path.length; i++) {
        const [x, y] = path[i - 1],
          dx = path[i][0] - x,
          dy = path[i][1] - y,
          d = Math.hypot(dx, dy) * s;
        if (d < 0.001) continue;
        segments.push({ x, y, dx, dy, d, at: length });
        length += d;
      }
      const count = Math.floor(length / 84);
      for (let i = 0; i < count; i++) {
        const at = ((i + 0.5) * length) / count;
        const seg = segments.find((t) => t.at + t.d >= at);
        if (!seg) continue;
        const f = (at - seg.at) / seg.d;
        const x = seg.x + seg.dx * f,
          y = seg.y + seg.dy * f;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(Math.atan2(seg.dy, seg.dx));
        ctx.scale(1 / s, 1 / s);
        ctx.beginPath();
        ctx.moveTo(-2.1, -px * 0.31);
        ctx.lineTo(1.8, 0);
        ctx.lineTo(-2.1, px * 0.31);
        ctx.lineWidth = 1.85;
        ctx.strokeStyle = "#fff";
        ctx.stroke();
        ctx.restore();
      }
    }
  }
  ctx.restore();
  const used = [];
  function free(x, y, w, h) {
    if (
      (x + w / 2 > plan.clientWidth - 56 && y - h / 2 < 147) ||
      x - w / 2 < 2 ||
      x + w / 2 > plan.clientWidth - 2 ||
      y - h / 2 < 2 ||
      y + h / 2 > plan.clientHeight - 2
    )
      return false;
    if (
      used.some(
        ([a, b, c, d]) =>
          Math.abs(a - x) < (w + c) / 2 + 2 &&
          Math.abs(b - y) < (h + d) / 2 + 2,
      )
    )
      return false;
    used.push([x, y, w, h]);
    return true;
  }
  function pill(p, text, col) {
    const [x, y] = screen(p);
    if (x < -6 || y < -6 || x > w + 6 || y > h + 6) return;
    ctx.lineWidth = 2.5;
    ctx.fillStyle = col;
    ctx.strokeStyle = "white";
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.font = "600 12px system-ui";
    const width = ctx.measureText(text).width + 18;
    const a = Math.min(
      Math.max(width / 2 + 5, x),
      w - (y < 175 ? 60 : 5) - width / 2,
    );
    for (const b of [y - 23, y + 23, y - 48, y + 48])
      if (free(a, b, width, 24)) {
        ctx.beginPath();
        ctx.roundRect(a - width / 2, b - 12, width, 24, 6);
        ctx.fillStyle = col;
        ctx.fill();
        ctx.fillStyle = "white";
        ctx.textAlign = "center";
        ctx.fillText(text, a, b + 4);
        break;
      }
  }
  if (leg) {
    pill(
      coords[leg.start],
      step ? journey.legs[step - 1].transfer.name : places[src][0],
      "#0b5446",
    );
    pill(coords[leg.end], leg.transfer?.name ?? places[dst][0], "#173f82");
  } else if (selected !== -1) {
    const r = shown.find((a) => a.idx === selected);
    if (r) pill([r.x, r.y], places[selected][0], "#0b5446");
  }
  if (s < 1.1) {
    for (let i = 3; i <= 10; i++) {
      const id = String(i).padStart(2, "0");
      const group = shown.filter((r) => r.idx >= 0 && places[r.idx][2] === id);
      if (!group.length) continue;
      const x = group.reduce((m, r) => m + r.x, 0) / group.length,
        y = group.reduce((m, r) => m + r.y, 0) / group.length;
      const [u, v] = screen([x, y]);
      if (free(u, v, 32, 21)) {
        ctx.fillStyle = "#174b42e6";
        ctx.beginPath();
        ctx.roundRect(u - 15, v - 10, 30, 20, 5);
        ctx.fill();
        ctx.font = "600 12px system-ui";
        ctx.textAlign = "center";
        ctx.fillStyle = "white";
        ctx.fillText(id, u, v + 4);
      }
    }
  }
  ctx.font = "500 11px system-ui";
  ctx.textAlign = "center";
  for (const r of shown) {
    if (r.idx < 0 || r.hall || r.w * s < 40 || r.h * s < 15) continue;
    const [x, y] = screen([r.x, r.y]),
      text = places[r.idx][0],
      tw = ctx.measureText(text).width;
    if (
      tw > r.w * s ||
      !ctx.isPointInPath(r.path, r.x * dpr, r.y * dpr, "evenodd") ||
      !free(x, y, tw, 14)
    )
      continue;
    ctx.fillStyle = "#48665f";
    ctx.fillText(text, x, y + 4);
  }
  const length =
    [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500]
      .filter((m) => (m * s) / 0.3048 <= 86)
      .pop() || 0.5;
  const size = (length * s) / 0.3048;
  ctx.fillStyle = "#ffffffed";
  ctx.fillRect(10, h - 37, size + 24, 29);
  ctx.fillStyle = "#26433b";
  ctx.textAlign = "left";
  ctx.fillText(length + " m", 21, h - 23);
  ctx.fillRect(21, h - 18, size, 2);
}
const local = (e) => {
  const r = plan.getBoundingClientRect();
  return [e.clientX - r.x, e.clientY - r.y];
};
function zoom(factor, center = [plan.clientWidth / 2, plan.clientHeight / 2]) {
  const before = world(center);
  view.s = Math.max(0.045, Math.min(65, view.s * factor));
  const after = world(center);
  view.x += before[0] - after[0];
  view.y += before[1] - after[1];
  render();
}
$("plus").onclick = () => zoom(1.45);
$("minus").onclick = () => zoom(1 / 1.45);
plan.onwheel = (e) => {
  e.preventDefault();
  zoom(Math.exp(-Math.max(-110, Math.min(110, e.deltaY)) * 0.003), local(e));
};
function hit(point) {
  const [x, y] = world(point);
  ctx.save();
  ctx.resetTransform();
  const r = shapes.findLast(
    (r) =>
      r.floor === level.value &&
      r.idx >= 0 &&
      ctx.isPointInPath(r.path, x, y, "evenodd"),
  );
  ctx.restore();
  return r?.idx ?? -1;
}
const fingers = new Map();
let moved = false,
  total = 0;
plan.onpointerdown = (e) => {
  plan.setPointerCapture(e.pointerId);
  fingers.set(e.pointerId, local(e));
  moved = fingers.size > 1;
  total = 0;
};
plan.onpointermove = (e) => {
  const p = local(e),
    prev = fingers.get(e.pointerId);
  if (!prev) {
    const k = hit(p);
    $("tip").textContent = k >= 0 ? label(k) : "";
    return;
  }
  $("tip").textContent = "";
  const dx = p[0] - prev[0],
    dy = p[1] - prev[1];
  total += Math.hypot(dx, dy);
  if (total > 5) moved = true;
  if (fingers.size > 1) {
    const q = [...fingers].find(([i]) => i !== e.pointerId)[1];
    const length = (x) => Math.max(2, Math.hypot(x[0] - q[0], x[1] - q[1]));
    zoom(length(p) / length(prev), q);
  } else {
    view.x -= dx / view.s;
    view.y -= dy / view.s;
    render();
  }
  fingers.set(e.pointerId, p);
};
plan.onpointerup = (e) => {
  fingers.delete(e.pointerId);
  if (!moved) {
    const k = hit(local(e));
    if (k >= 0) focusRoom(k);
  }
};
plan.onpointercancel = (e) => fingers.delete(e.pointerId);
plan.onpointerleave = () => ($("tip").textContent = "");
window.onresize = () => {
  if (!document.activeElement.matches("input")) syncFields();
  if (step >= 0) choose(step);
  else fitBuilding();
};
update();
choose(1);
