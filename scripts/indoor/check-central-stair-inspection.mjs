// Run on the built local campus app. This test uses only visible controls.
// node scripts/indoor/check-central-stair-inspection.mjs http://127.0.0.1:8625/ ./proof
import assert from "node:assert/strict";
import process from "node:process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { chromium, expect as baseExpect } from "@playwright/test";
const expect = baseExpect.configure({ timeout: 120000 });

const app = new URL(process.argv[2]);
assert.equal(app.protocol, "http:");
assert.equal(app.hostname, "127.0.0.1");
const output = process.argv[3];
assert(output);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1376, height: 960 } });
const errors = [],
  checks = [];
page.setDefaultTimeout(180000);
page.on("pageerror", (error) => errors.push(error.message));
await page.route("**/*", (route) => {
  const url = new URL(route.request().url());
  if (url.origin === app.origin || ["data:", "blob:"].includes(url.protocol))
    return route.continue();
  errors.push("Unexpected request to " + url.origin);
  return route.abort();
});
const inspector = page.getByLabel("Selected connector", { exact: true });
const result = page.getByTestId("project-route-result");
const loaded = { timeout: 210000 };
async function landing(name) {
  const field = page.getByRole("combobox", { name, exact: true });
  await field.fill("08-S101");
  const option = page
    .getByRole("listbox", { name: name + " results" })
    .getByRole("option")
    .filter({ hasText: /^08-S101\b/ });
  await expect(option).toHaveCount(1, loaded);
  await option.click();
}
async function checkTrip(file, closed = false, reverse = false) {
  await expect(result).toContainText(closed ? "33.9 m" : "25.8 m", loaded);
  await expect(
    page
      .locator("h2")
      .filter({ hasText: reverse ? /08-S101.*09-201/ : /09-201.*08-S101/ }),
  ).toBeVisible(loaded);
  await expect(result).toContainText("0 floor changes");
  await expect(result).toContainText("2 short level changes");
  await expect(result).toContainText(closed ? "six curved steps" : "1948987");
  const flights = ["west", closed ? "curved" : "side"];
  if (reverse) flights.reverse();
  await expect(result.getByTestId("campus-heights").locator("li")).toHaveText(
    flights.map(
      (name) =>
        "Take 6 " +
        name +
        " steps " +
        (reverse ? "down" : "up") +
        " 1 m on Floor 1.",
    ),
    loaded,
  );
  await expect(inspector).toHaveCount(0);
  for (const marker of ["A", "B"]) {
    await expect(
      page.locator('.campus-endpoint[data-endpoint="' + marker + '"]'),
    ).toBeVisible(loaded);
  }
  await result.scrollIntoViewIfNeeded();
  await page.getByRole("button", { name: "Fit route", exact: true }).click();
  await page.waitForTimeout(2200);
  const image = await page.screenshot({ path: join(output, file + ".png") });
  checks.push({
    file: file + ".png",
    sha256: createHash("sha256").update(image).digest("hex"),
    result: await result.innerText(),
    inspector: false,
  });
}
try {
  app.hash =
    "/projects/indoor?" +
    new URLSearchParams({
      from: "rm-1450417-f65fe5d929e4",
      to: "rm-1487816-ef5569f50756",
      central: "walk",
      package: "/data/unbc-full/project.json",
      view: "2d",
      paths: "1",
      manifest: "/data/unbc/manifest.json",
    });
  await page.goto(app.href, { waitUntil: "domcontentloaded" });
  await expect(page.getByLabel("Route network", { exact: true })).toHaveValue(
    "central",
    loaded,
  );
  await expect(page.locator(".project-published-loading")).toHaveCount(
    0,
    loaded,
  );
  await landing("Route destination");
  await checkTrip("side");
  const details = page.locator("details.campus-closures:visible").first();
  if (!(await details.evaluate((el) => el.open)))
    await details.locator("summary").click();
  const close = page.getByRole("checkbox", { name: /^Close 08 side door/ });
  await close.check();
  await checkTrip("side-closed", true);
  // Browsing the stair explicitly must still show its disabled source flight.
  await page.locator(".project-directions-header .project-back").click();
  await page.getByLabel("Search indoor map").fill("08-S101");
  await page
    .locator(".project-place-list button")
    .filter({ hasText: /08-S101/ })
    .click();
  await expect(inspector).toContainText("1982431", loaded);
  await expect(inspector).toContainText("Disabled connection.");
  checks.push({ inspection: await inspector.innerText() });
  await page
    .locator(".project-place-actions")
    .getByRole("button", { name: "Directions", exact: true })
    .click();
  await expect(inspector).toHaveCount(0);
  if (!(await details.evaluate((el) => el.open)))
    await details.locator("summary").click();
  await expect(close).toBeChecked();
  await expect(result).toContainText("33.9 m", loaded);
  await page
    .getByRole("button", { name: "Swap start and destination" })
    .click();
  await checkTrip("side-return", true, true);
  if (!(await details.evaluate((el) => el.open)))
    await details.locator("summary").click();
  await close.uncheck();
  await landing("Route start");
  await checkTrip("side-return-open", false, true);
  assert.deepEqual(errors, []);
  await writeFile(
    join(output, "inspection.json"),
    JSON.stringify({ viewport: page.viewportSize(), checks, errors }, null, 2) +
      "\n",
  );
} finally {
  await browser.close();
}
