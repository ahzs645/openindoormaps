import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { generateFloorOpeningFixture } from "../fixtures/indoor-floor-opening";
import { readIndoorProject } from "../../app/indoor-project/package";
import campusPlaces from "../../app/campus-map/scene/places.json" with { type: "json" };
import west from "../../app/campus-map/west-entrance.json" with { type: "json" };

async function changeCampusFloor(page: Page, name: string) {
  await page.getByRole("button", { name: "Open level selector" }).click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
}

const base = process.env.PAGES_BASE_PATH ?? "/openindoormaps/";
let zipPath = process.env.INDOOR_PROJECT_ZIP ?? "";
test.beforeAll(async () => {
  if (!zipPath) zipPath = (await generateFloorOpeningFixture()).path;
});

for (const mobile of [false, true]) {
  test(`The UNBC west entrance switches between steps and the ramp on ${mobile ? "mobile" : "desktop"}`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(
      mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
    );
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const trip = new URLSearchParams({
      from: west["07-179"],
      to: west["08-S101"],
      profile: "walk",
    });
    await page.goto(`${base}#/projects/campus?${trip}`);
    const atlas = page.frameLocator(
      '[title="UNBC central hallways and directions"]',
    );
    const directions = atlas.locator("body");
    await expect(
      atlas.getByRole("button", { name: /^Campus floor [1-4]$/ }),
    ).toHaveCount(4, { timeout: 45_000 });
    await expect(directions).toContainText(
      "Up 1 m on Floor 1 · 6 steps · 07–08 · curved steps",
    );
    await expect(directions).toContainText("Floor 1 · 33 m");
    const drawing = atlas.locator("#surface > svg");
    const overlay = drawing.locator('[data-layer="trip"]');
    await expect(overlay).toHaveCount(1);
    const mounted = await drawing.elementHandle();
    if (!mounted) throw new Error("Campus floor SVG failed to mount");
    // Hidden marker leaders can retain line coordinates from the initial fit.
    const renderedRoute = () =>
      overlay.evaluate((element) => {
        const copy = element.cloneNode(true) as Element;
        for (const leader of copy.querySelectorAll(
          '[data-leader][display="none"]',
        )) {
          leader.remove();
        }
        return copy.innerHTML;
      });
    const steps = await renderedRoute();
    const profile = atlas.getByLabel("Route profile");
    await profile.selectOption("nosteps");
    await expect(directions).toContainText(
      "Up 1 m on Floor 1 · Ramp · 07–08 · switchback ramp",
    );
    await expect(directions).toContainText("Floor 1 · 46 m");
    await expect(directions).toContainText("Arrive at 08-S101");
    await expect(directions).not.toContainText(
      "6 steps · 07–08 · curved steps",
    );
    expect(await mounted.evaluate((node) => node.isConnected)).toBe(true);
    expect(await renderedRoute()).not.toEqual(steps);
    await profile.selectOption("walk");
    await expect(directions).toContainText("Floor 1 · 33 m");
    expect(await mounted.evaluate((node) => node.isConnected)).toBe(true);
    expect(await renderedRoute()).toEqual(steps);

    // A different plate must start clean and returning must restore the route.
    await atlas.locator('[data-act="sample"][data-value="1"]').click();
    await expect(drawing).toHaveAttribute("aria-label", /Floor 3$/);
    await atlas.locator('[data-act="sample"][data-value="14"]').click();
    await expect(drawing).toHaveAttribute("aria-label", /Floor 1$/);
    await expect(directions).toContainText("Arrive at 08-S101");
    expect(await renderedRoute()).toEqual(steps);
    for (const layer of ["trip", "trials", "entry", "staff"]) {
      await expect(drawing.locator(`[data-layer="${layer}"]`)).toHaveCount(1);
    }
    expect(errors).toEqual([]);
  });

  test(`Pages supports ZIP import, floors, export and refresh on ${mobile ? "mobile" : "desktop"}`, async ({
    page,
    request,
  }) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize(
      mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
    );
    // A direct route and reload must work on a host without SPA rewrites.
    await page.goto(`${base}#/projects/indoor`);
    await expect(
      page.getByRole("heading", { name: "Indoor project workspace" }),
    ).toBeVisible();
    for (const asset of [
      "favicon.svg",
      "images/oim-ctrl-logo.svg",
      "revit/ahsz-preview.png",
      "images/vendor-reference-icons/stairs.png",
      "models/vendor-reference-models/new_escalator.glb",
    ]) {
      const response = await request.get(base + asset);
      expect(response.ok(), asset).toBe(true);
      expect(response.headers()["content-type"], asset).not.toContain(
        "text/html",
      );
    }
    await page.locator('input[type="file"]').setInputFiles(zipPath);
    await expect(page.locator('p.project-status[role="status"]')).toContainText(
      "Loaded",
      {
        timeout: 60_000,
      },
    );
    await page
      .getByRole("button", { name: "Review project", exact: true })
      .click();
    const floor = page.getByLabel("Map floor", { exact: true });
    await expect(floor).toBeVisible();
    expect(await floor.locator("option").count()).toBeGreaterThan(1);
    const options = await floor
      .locator("option")
      .evaluateAll((items) =>
        items.map((item) => (item as HTMLOptionElement).value),
      );
    await floor.selectOption(options[1]);
    await expect(floor).toHaveValue(options[1]);
    // This renderer fixture has saved arrivals but no doors or edges. Select
    // inside endpoints explicitly; the default hallway mode must refuse it.
    await page
      .getByRole("button", { name: "Route endpoints", exact: true })
      .click();
    await page
      .getByRole("menuitemradio", { name: "Inside room", exact: true })
      .click();
    // Exercise the bundled route worker on the static Pages host too.
    const departure = page.getByLabel("Route start", { exact: true });
    const arrival = page.getByLabel("Route destination", { exact: true });
    const roomKey = await departure
      .locator("option")
      .nth(1)
      .getAttribute("value");
    await departure.selectOption(roomKey!);
    await arrival.selectOption(roomKey!);
    await expect(page.getByTestId("project-route-result")).toContainText(
      "0.0 m",
      { timeout: 30_000 },
    );

    await page.getByRole("button", { name: "2D rooms", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "2D rooms", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "3D rooms", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "3D rooms", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await page
      .getByRole("button", { name: "Export campus viewer", exact: true })
      .click();
    await expect(page.locator('p.project-status[role="status"]')).toContainText(
      "Campus viewer ready",
      { timeout: 60_000 },
    );
    const downloadEvent = page.waitForEvent("download");
    await page
      .getByRole("link", { name: "Download campus viewer ZIP", exact: true })
      .click();
    const file = await (await downloadEvent).path();
    expect(file).toBeTruthy();
    const viewer = await readIndoorProject(
      new Uint8Array(await readFile(file!)),
    );
    expect(viewer.manifest.format).toBe("openindoormaps-viewer");
    await page.reload();
    await expect(page.locator('p.project-status[role="status"]')).toContainText(
      "Loaded",
      {
        timeout: 60_000,
      },
    );
    expect(page.url()).toContain("#/projects/indoor");
    expect(errors).toEqual([]);
  });
}

test("The public 3D map paints the campus before preloading one interior", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const files: string[] = [];
  let resume!: () => void;
  const delay = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.context().route("**/*.bin", async (route) => {
    const name = new URL(route.request().url()).pathname.split("/").at(-1)!;
    files.push(name.split("-")[0]);
    if (name.startsWith("1-")) await delay;
    await route.continue();
  });
  const view = page.locator(".scene-viewport");
  await page.goto(base);
  await page.getByRole("link", { name: /UNBC · 3D campus map/ }).click();
  try {
    await expect(view).toHaveAttribute("data-layer", "outline", {
      timeout: 30_000,
    });
    await expect
      .poll(() => files, { timeout: 15_000 })
      .toEqual(["campus", "1"]);
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect(view).toHaveAttribute("data-layer", "outline");
  } finally {
    resume();
  }
  await expect(view).toHaveAttribute("data-layer", "interior", {
    timeout: 15_000,
  });
  await page.getByRole("button", { name: "Fit campus" }).click();
  await expect(view).toHaveAttribute("data-layer", "outline");
  await page.getByRole("button", { name: "Directions", exact: true }).click();
  await page.getByRole("button", { name: "Try 08-155 to 10-1060" }).click();
  await page.getByRole("button", { name: "Get directions" }).click();
  await expect(page.getByTestId("route-summary")).toContainText("30.1 m", {
    timeout: 20_000,
  });
  await expect(view).toHaveAttribute("data-layer", "interior");
  expect(files).toEqual(["campus", "1"]);
  await changeCampusFloor(page, "Floor 2");
  await expect(view).toHaveAttribute("data-status", "ready", {
    timeout: 15_000,
  });
  expect(files).toEqual(["campus", "1", "2"]);
});

async function observeCampusLabels(page: Page) {
  await page.addInitScript(() => {
    const proto = CanvasRenderingContext2D.prototype;
    const draw = proto.fillText;
    const clear = proto.clearRect;
    const labels = new Map<string, [number, number]>();
    Object.assign(globalThis, { campusLabels: labels });
    proto.clearRect = function (...args) {
      if (this.canvas.closest(".scene-viewport")) labels.clear();
      clear.apply(this, args);
    };
    proto.fillText = function (text, x, y, ...args) {
      if (this.canvas.closest(".scene-viewport")) labels.set(text, [x, y]);
      draw.call(this, text, x, y, ...args);
    };
  });
  const labels = () =>
    page.evaluate(() =>
      Object.fromEntries(
        (
          globalThis as typeof globalThis & {
            campusLabels: Map<string, [number, number]>;
          }
        ).campusLabels,
      ),
    );
  return labels;
}

function campusTrip(from: string, to: string) {
  const place = (number: string) =>
    campusPlaces.find((p) => p.number === number)!.key;
  return new URLSearchParams({
    from: place(from),
    to: place(to),
    profile: "walk",
  });
}

test("A cross-campus trip stays clear of the directions panel on resize and floor changes", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 800 });
  const labels = await observeCampusLabels(page);
  const files: string[] = [];
  page.on("request", (request) => {
    const name = new URL(request.url()).pathname.split("/").at(-1)!;
    if (name.endsWith(".bin")) files.push(name.split("-")[0]);
  });
  const trip = campusTrip("03-002", "10-4000");
  await page.goto(base + "#/projects/campus/3d?" + trip);
  const view = page.locator(".scene-viewport");
  await expect(view).toHaveAttribute("data-layer", "interior", {
    timeout: 30_000,
  });
  await expect
    .poll(async () => {
      const points = await labels();
      return ["A", "To 4"].every(
        (id) => points[id]?.[0] > 400 && points[id][0] < 1240,
      );
    })
    .toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  const handle = page.getByRole("button", { name: "Resize map panel" });
  // Crossing the desktop breakpoint starts with a collapsed drawer.
  await handle.click();
  await expect
    .poll(async () => {
      const points = await labels();
      const bottom = (await handle.boundingBox())?.y ?? 0;
      return (
        bottom > 330 &&
        bottom < 380 &&
        ["A", "To 4"].every(
          (id) => points[id]?.[1] > 125 && points[id][1] + 14 < bottom,
        )
      );
    })
    .toBe(true);
  await page
    .getByRole("button", { name: "Collapse map panel" })
    .click({ position: { x: 45, y: 185 } });
  await changeCampusFloor(page, "Floor 4");
  await expect
    .poll(async () => Object.keys(await labels()), { timeout: 30_000 })
    .toEqual(expect.arrayContaining(["From 1", "B"]));
  // Near the campus boundary the lift symbol and route projection differ
  // by about 7 mm. Keep the actual transfer above the line on arrival.
  const transfer = view.locator(".scene-lift.scene-transfer");
  await expect(transfer).toHaveAccessibleName("Lift 10 West");
  await expect(transfer).toBeVisible();
  await changeCampusFloor(page, "Floor 1");
  await expect
    .poll(async () => Object.keys(await labels()))
    .toEqual(expect.arrayContaining(["A", "To 4"]));
  // The wide zoom needed for a long route must not override Fit campus.
  await page.getByRole("button", { name: "Fit campus" }).click();
  await expect(view).toHaveAttribute("data-layer", "outline");
  await expect(page.getByTestId("route-summary")).toContainText("446.6 m");
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect
    .poll(async () => Object.keys(await labels()))
    .toEqual(expect.arrayContaining(["A", "To 4"]));
  expect(files).toEqual(["campus", "1", "4"]);
});

test.describe("Campus map gestures", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    contextOptions: { reducedMotion: "reduce" },
  });

  async function gestures(page: Page) {
    const session = await page.context().newCDPSession(page);
    return async (
      type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
      points: [number, number][] = [],
    ) => {
      await session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: points.map(([x, y], i) => ({ x, y, id: i + 1 })),
      });
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
    };
  }

  test("A short final leg keeps the lift, destination and room number separate", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const labels = await observeCampusLabels(page);
    const trip = campusTrip("08-155", "03-1032");
    await page.goto(base + "#/projects/campus/3d?" + trip);
    await expect(page.getByTestId("route-summary")).toContainText("329.4 m", {
      timeout: 30_000,
    });
    await page
      .getByRole("button", { name: "Collapse map panel" })
      .click({ position: { x: 45, y: 185 } });
    await changeCampusFloor(page, "Floor 2");
    await expect
      .poll(async () => Object.keys(await labels()), { timeout: 30_000 })
      .toEqual(expect.arrayContaining(["From 1", "B", "03-1032"]));
    const lift = page.locator(".scene-lift.scene-transfer");
    await lift.click();
    await expect(lift.locator("span")).toBeVisible();
    await lift.press("Escape");
    await page.getByRole("button", { name: "Resize map panel" }).click();
    await expect.poll(async () => (await labels()).B[1]).toBeLessThan(320);
    const drawn = await labels();
    const button = (await lift.boundingBox())!;
    expect(drawn["From 1"][1] + 10).toBeLessThan(button.y);
    expect(drawn.B[1] - 12).toBeGreaterThan(button.y + button.height);
    expect(drawn["03-1032"][1] - 10).toBeGreaterThan(drawn.B[1] + 12);
  });

  test("A moving pinch and a cancelled tilted drag keep the route attached to the floor", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const touch = await gestures(page);
    const labels = await observeCampusLabels(page);
    const trip = campusTrip("08-155", "10-1060");
    await page.goto(base + "#/projects/campus/plan?" + trip);
    const floor = page.locator(".scene-viewport canvas[aria-label]");
    await expect(page.getByTestId("route-summary")).toContainText("30.1 m", {
      timeout: 30_000,
    });
    await expect
      .poll(async () => Object.keys(await labels()), { timeout: 30_000 })
      .toEqual(expect.arrayContaining(["A", "B", "08-155", "10-1060"]));
    const half = await labels();
    // The route pins previously obscured the two endpoint numbers.
    expect(half["08-155"][1] - half.A[1]).toBeGreaterThan(22);
    expect(half.B[1] - half["10-1060"][1]).toBeGreaterThan(22);
    await page
      .getByRole("button", { name: "Collapse map panel" })
      .click({ position: { x: 45, y: 185 } });
    await expect
      .poll(async () => (await labels()).A[1])
      .toBeGreaterThan(half.A[1] + 100);
    const start = await labels();
    await touch("touchStart", [
      [117, 300],
      [217, 300],
    ]);
    await touch("touchMove", [
      [131, 322],
      [251, 322],
    ]);
    await touch("touchEnd");
    const zoomed = await labels();
    for (const id of ["A", "B"]) {
      expect(zoomed[id][0]).toBeCloseTo(191 + (start[id][0] - 167) * 1.2, 1);
      expect(zoomed[id][1]).toBeCloseTo(322 + (start[id][1] - 300) * 1.2, 1);
    }

    await page.getByRole("link", { name: "3D map", exact: true }).click();
    await expect(floor).toHaveAttribute("aria-label", "3D campus map");
    await expect
      .poll(async () => (await labels()).A[1])
      .toBeLessThan(zoomed.A[1] - 10);
    const tilted = await labels();
    await touch("touchStart", [[174, 337]]);
    await touch("touchMove", [[187, 361]]);
    await touch("touchMove", [[191, 367]]);
    expect(await floor.evaluate((el) => el.style.transform)).toContain(
      "translate3d",
    );
    // An embedding page may have no outer container to clip the preview.
    const overflow = await page
      .locator(".scene-viewport")
      .evaluate((view) => [
        view.scrollWidth - view.clientWidth,
        view.scrollHeight - view.clientHeight,
      ]);
    expect(overflow).toEqual([0, 0]);
    const moved = await labels();
    await touch("touchCancel");
    expect(await floor.evaluate((el) => el.style.transform)).toBe("");
    const released = await labels();
    for (const id of ["A", "B"]) {
      expect(moved[id][0]).toBeCloseTo(tilted[id][0] + 17, 1);
      expect(moved[id][1]).toBeCloseTo(tilted[id][1] + 30, 1);
      expect(released[id][0]).toBeCloseTo(moved[id][0], 2);
      expect(released[id][1]).toBeCloseTo(moved[id][1], 2);
    }
    // Raising the sheet shifts the map up, keeping the user's zoom and pan.
    await page.getByRole("button", { name: "Resize map panel" }).click();
    await expect
      .poll(async () => (await labels()).A[1])
      .toBeLessThan(released.A[1] - 90);
    const raised = await labels();
    for (const id of ["A", "B"]) {
      expect(raised[id][0]).toBeCloseTo(released[id][0], 2);
    }
    expect(raised.A[1] - raised.B[1]).toBeCloseTo(
      released.A[1] - released.B[1],
      2,
    );
  });

  test("The detailed atlas anchors touch and wheel zoom through its final SVG redraw", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const touch = await gestures(page);
    // An altered gzip timestamp leaves the content decompressible. The
    // worker must still reject it before opening the sandbox and allow retry.
    const damaged = await readFile(
      new URL("../../app/campus-map/atlas.bin", import.meta.url),
    );
    damaged[4] ^= 1;
    await page
      .context()
      .route("**/atlas-*.bin", (route) => route.fulfill({ body: damaged }), {
        times: 1,
      });
    await page.goto(base + "#/projects/campus");
    await expect(page.getByRole("alert")).toContainText(
      "package could not be opened",
      { timeout: 30_000 },
    );
    await expect(page.locator("iframe")).toHaveCount(0);
    await page.getByRole("button", { name: "Try again" }).click();
    const surface = page
      .frameLocator('[title="UNBC central hallways and directions"]')
      .locator("#surface");
    const drawing = surface.locator(":scope > svg");
    await expect(drawing).toBeVisible({ timeout: 45_000 });
    const rect = (await surface.boundingBox())!;
    const anchor = await drawing.evaluate((node) => {
      const svg = node as SVGSVGElement;
      const box = svg.parentElement!.getBoundingClientRect();
      const p = new DOMPoint(box.left + 187, box.top + 189).matrixTransform(
        svg.getScreenCTM()!.inverse(),
      );
      return [p.x, p.y];
    });
    await touch("touchStart", [
      [rect.x + 137, rect.y + 189],
      [rect.x + 237, rect.y + 189],
    ]);
    await touch("touchMove", [
      [rect.x + 151, rect.y + 211],
      [rect.x + 271, rect.y + 211],
    ]);
    await touch("touchEnd");
    const result = await drawing.evaluate(async (node, [x, y]) => {
      const svg = node as SVGSVGElement;
      const space = svg.parentElement!;
      const box = space.getBoundingClientRect();
      const at = (p: DOMPoint) => {
        const point = p.matrixTransform(svg.getScreenCTM()!);
        return [point.x - box.left, point.y - box.top];
      };
      const pinch = at(new DOMPoint(x, y));
      const clientX = box.left + 82,
        clientY = box.top + 134;
      const cursor = new DOMPoint(clientX, clientY).matrixTransform(
        svg.getScreenCTM()!.inverse(),
      );
      const before = svg.getAttribute("viewBox");
      for (let i = 0; i < 7; i++)
        space.dispatchEvent(
          new WheelEvent("wheel", {
            clientX,
            clientY,
            deltaY: -12,
            cancelable: true,
          }),
        );
      const deferred = before === svg.getAttribute("viewBox");
      await new Promise(requestAnimationFrame);
      const preview = at(cursor);
      const deadline = performance.now() + 3000;
      while (
        svg.getAttribute("viewBox") === before &&
        performance.now() < deadline
      )
        await new Promise(requestAnimationFrame);
      return {
        pinch,
        refreshed: svg.getAttribute("viewBox") !== before,
        deferred,
        preview,
        final: at(cursor),
        style: svg.style.transform,
      };
    }, anchor);
    expect(result.pinch[0]).toBeCloseTo(211, 2);
    expect(result.pinch[1]).toBeCloseTo(211, 2);
    expect(result.deferred).toBe(true);
    expect(result.refreshed).toBe(true);
    for (const point of [result.preview, result.final]) {
      expect(point[0]).toBeCloseTo(82, 2);
      expect(point[1]).toBeCloseTo(134, 2);
    }
    expect(result.style).toBe("");

    // A pan moves the map one for one while the distance scale stays put.
    const pan = await drawing.evaluateHandle((node) => {
      const svg = node as SVGSVGElement;
      const { e, f } = svg.getScreenCTM()!;
      const label = node.ownerDocument.querySelector("#distance")!.firstChild!;
      return { svg, label, e, f };
    });
    await touch("touchStart", [[rect.x + 137, rect.y + 189]]);
    await touch("touchMove", [[rect.x + 154, rect.y + 210]]);
    await touch("touchEnd");
    const shifted = await pan.evaluate(({ svg, label, e, f }) => {
      const m = svg.getScreenCTM()!;
      return { dx: m.e - e, dy: m.f - f, sameLabel: label.isConnected };
    });
    await pan.dispose();
    expect(shifted.dx).toBeCloseTo(17, 2);
    expect(shifted.dy).toBeCloseTo(21, 2);
    expect(shifted.sameLabel).toBe(true);

    // Reduced motion commits immediately. With animation enabled two quick
    // presses accumulate from the destination, even before the first paint.
    const scale = () =>
      drawing.evaluate((node) => (node as SVGSVGElement).getScreenCTM()!.a);
    const initial = await scale();
    await drawing.evaluate((node) =>
      node.ownerDocument.querySelector<HTMLButtonElement>("#zoomin")!.click(),
    );
    expect(await scale()).toBeCloseTo(initial * 1.5, 4);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const immediate = await drawing.evaluate((node) => {
      const zoom =
        node.ownerDocument.querySelector<HTMLButtonElement>("#zoomin")!;
      zoom.click();
      zoom.click();
      return (node as SVGSVGElement).getScreenCTM()!.a;
    });
    expect(immediate).toBeCloseTo(initial * 1.5, 4);
    await expect.poll(scale).toBeCloseTo(initial * 1.5 ** 3, 4);
  });
});

test("Simple 2D switches between the detailed atlas and the coloured floor without losing a route", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const labels = await observeCampusLabels(page);
  await page.goto(base + "#/projects/campus");
  await page.getByRole("link", { name: "Simple 2D" }).click();
  const view = page.locator(".scene-viewport");
  await expect(view).toHaveAttribute("data-layer", "interior", {
    timeout: 30_000,
  });
  await expect(page.getByRole("button", { name: "Tilt up" })).toHaveCount(0);
  await page.getByText("Map key", { exact: true }).click();
  await expect(page.locator(".scene-key")).toContainText("shared pathways");
  await page.getByText("Map key", { exact: true }).click();
  await page.getByRole("button", { name: "Directions", exact: true }).click();
  await page.getByRole("button", { name: "Try 08-155 to 10-1060" }).click();
  await page.getByRole("button", { name: "Get directions" }).click();
  await expect(page.getByTestId("route-summary")).toContainText("30.1 m", {
    timeout: 20_000,
  });
  const handle = page.getByRole("button", { name: "Resize map panel" });
  await expect
    .poll(async () => {
      const points = await labels();
      const top = (await handle.boundingBox())?.y ?? 0;
      return ["A", "B"].every(
        (id) => points[id]?.[1] > 112 && points[id][1] + 14 < top,
      );
    })
    .toBe(true);
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByTestId("mobile-current-instruction")).toContainText(
    "08-155",
  );
  await page.getByRole("button", { name: "Next step", exact: true }).click();
  await expect(page.getByTestId("mobile-current-instruction")).toContainText(
    "building 10",
  );
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page
    .getByRole("button", { name: "Collapse map panel" })
    .click({ position: { x: 15, y: 170 } });
  await page.getByRole("link", { name: "3D map", exact: true }).click();
  await expect(page.getByRole("button", { name: "Tilt up" })).toBeVisible();
  await expect(page.getByTestId("route-summary")).toContainText("30.1 m");
  await page.getByRole("link", { name: "2D map", exact: true }).click();
  await expect(page).toHaveURL(
    /#\/projects\/campus\?profile=walk&from=.+&to=.+/,
  );
});

test("Neighbouring buildings stay selectable on a phone campus overview", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const labels = await observeCampusLabels(page);
  await page.goto(base + "#/projects/campus/3d");
  const view = page.locator(".scene-viewport");
  await expect(view).toHaveAttribute("data-status", "ready", {
    timeout: 30_000,
  });
  for (const id of ["09", "10"]) {
    await expect(view).toHaveAttribute("data-layer", "outline");
    const positions = await labels();
    expect(Object.keys(positions)).toHaveLength(8);
    const [x, y] = positions["Building " + id];
    await view.locator("canvas[aria-label]").click({ position: { x, y } });
    await expect(view).toHaveAttribute("data-layer", "interior");
    await expect
      .poll(async () =>
        Object.keys(await labels()).some((n) => n.startsWith(id + "-")),
      )
      .toBe(true);
    await page.getByRole("button", { name: "Fit campus" }).click();
  }
});

test("Simple 2D and 3D only show theatre tiers on request", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto(base + "#/projects/campus/plan");
  const view = page.locator(".scene-viewport");
  const mode = page.getByRole("combobox", { name: "Theatre display" });
  await expect(view).toHaveAttribute("data-status", "ready", {
    timeout: 30_000,
  });
  await expect(mode).toHaveValue("solid");
  await changeCampusFloor(page, "Floor 2");
  await expect(view).toHaveAttribute("data-status", "ready", {
    timeout: 30_000,
  });
  await expect(mode).toHaveValue("solid");
  await mode.selectOption("steps");
  await page.getByRole("link", { name: "3D map", exact: true }).click();
  await expect(mode).toHaveValue("steps");
  await changeCampusFloor(page, "Floor 3");
  await expect(view).toHaveAttribute("data-status", "ready", {
    timeout: 30_000,
  });
  await mode.selectOption("solid");
  await changeCampusFloor(page, "Floor 4");
  await expect(view).toHaveAttribute("data-status", "ready", {
    timeout: 30_000,
  });
  await expect(mode).toHaveCount(0);
});

test("Elevators follow the selected floor in Simple 2D and 3D", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto(base + "#/projects/campus/plan");
  const view = page.locator(".scene-viewport");
  const ready = () =>
    expect(view).toHaveAttribute("data-status", "ready", { timeout: 30_000 });
  await ready();
  const markers = view.locator(".scene-lift");
  await expect(markers).toHaveCount(9);
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  const button = view.locator(".scene-lift:visible").first();
  await expect(button).toBeVisible();
  await button.focus();
  await button.press("Enter");
  await expect(button.locator("span")).toBeVisible();
  await button.press("Escape");
  await expect(button.locator("span")).toBeHidden();
  await page.getByRole("link", { name: "3D map", exact: true }).click();
  await expect(markers).toHaveCount(9);
  await changeCampusFloor(page, "Floor 4");
  await ready();
  await expect(markers).toHaveCount(6);
  await changeCampusFloor(page, "Basement");
  await ready();
  await expect(markers).toHaveCount(0);
});

test("The shared campus picker, place card and lift directions follow actual floors", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto(base + "#/projects/campus/3d");
  const view = page.locator(".scene-viewport");
  await expect(view).toHaveAttribute("data-status", "ready", {
    timeout: 30_000,
  });
  const picker = page.getByRole("button", { name: "Open level selector" });
  await picker.click();
  await page
    .getByRole("menuitem", { name: "Change the currently selected building" })
    .click();
  await page
    .getByRole("menuitem", { name: "Building 06", exact: true })
    .click();
  await expect(page.getByRole("menuitemradio")).toHaveCount(2);
  await page.getByRole("menuitemradio", { name: "Floor 3" }).click();
  await expect(view).toHaveAttribute("data-floor", "3");
  await expect(view).toHaveAttribute("data-layer", "interior", {
    timeout: 15_000,
  });
  await page.getByPlaceholder(/Search UNBC/).fill("bookstore");
  await page
    .getByRole("button", { name: /07-240/ })
    .first()
    .click();
  await expect(picker).toHaveAttribute("title", "Building 07");
  await expect(view).toHaveAttribute("data-floor", "1");
  await expect(page.getByText("Bookstore", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Directions", exact: true }).click();
  await page.getByPlaceholder("Choose starting point").fill("07-236");
  await page
    .getByRole("button", { name: /07-236/ })
    .first()
    .click();
  await expect(page.getByTestId("route-summary")).toContainText("3.9 m");
  await expect(page.getByText(/verify access on site/i)).toHaveCount(0);
  await page
    .getByRole("combobox", { name: "Route profile" })
    .selectOption("nosteps");
  await expect(page.getByTestId("route-summary")).toContainText("3.9 m");
  await page.getByPlaceholder("Choose starting point").fill("10-1000");
  const dest = page.getByPlaceholder(/Choose destination/);
  await dest.fill("10-2000");
  await dest.press("Enter");
  await expect(page.getByTestId("route-summary")).toContainText("12.4 m");
  await expect(page).toHaveURL(/profile=nosteps&from=.+&to=.+/);
  await page.reload();
  await expect(page.getByTestId("route-summary")).toContainText("12.4 m", {
    timeout: 20_000,
  });
  await expect(view).toHaveAttribute("data-layer", "interior", {
    timeout: 20_000,
  });
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByTestId("hospital-desktop-preview")).toBeVisible();
  const next = page.getByRole("button", { name: "Next step", exact: true });
  await next.click();
  await expect(view).toHaveAttribute("data-floor", "1");
  await next.click();
  await expect(view).toHaveAttribute("data-floor", "2");
  await expect(picker).toHaveAttribute("title", "Building 10");
  await page
    .getByRole("button", { name: "Previous step", exact: true })
    .click();
  await expect(view).toHaveAttribute("data-floor", "1");
});

test("Hospital map icons and shared place photos load under the Pages base path", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const marker = page.waitForResponse((response) => {
    const path = new URL(response.url()).pathname;
    return (
      path.startsWith(base + "assets/bc-hospital/") && path.endsWith(".png")
    );
  });
  await page.goto(base + "#/bc-hospital");
  expect((await marker).ok()).toBe(true);
  await page.getByPlaceholder("Search the hospital...").fill("Gift Shop");
  await page
    .getByRole("button", { name: /^Gift Shop Retail Services/ })
    .click();
  const photo = page.getByTestId("location-detail").getByRole("img", {
    name: "Gift Shop photo",
  });
  await expect(photo).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
});
