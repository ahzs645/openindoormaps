// Run against two actual, compressed campus viewers. See docs/unbc-central-hallways.md.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { chromium } from "@playwright/test";

const [, , before, after = "app/campus-map/atlas.bin"] = process.argv;
assert(before, "Pass the original atlas.bin as the first argument");
const sha = (data) => createHash("sha256").update(data).digest("hex");
const sources = [before, after].map((file) => {
  const bytes = readFileSync(file);
  return { sha256: sha(bytes), html: gunzipSync(bytes).toString() };
});
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
});
const records = [];
const expected = new Map();

// Pairs of built-in example buttons display floors 1, 3 and 4 respectively.
// Some trips span multiple floors. Measure displaying their first leg.
const pairs = [
  [14, 11],
  [12, 1],
  [4, 18],
];
async function run(viewport, version) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setContent(sources[version].html);
  await page.waitForFunction(() => window.atlasReady);
  await page.evaluate(async () => {
    await document.fonts.ready;
    const original = openPlan;
    openPlan = (...args) => (window.opened = original(...args));
    showTab("route");
  });
  const warmup = pairs.flat();
  const cycle = pairs.flatMap(([a, b]) => [a, b, a, b]);
  const schedule = [...warmup, ...Array(3).fill(cycle).flat()];
  for (const [iteration, sample] of schedule.entries()) {
    const { change, ms, frames, result } = await page.evaluate(
      async (sample) => {
        const old = plate.id;
        const button = document.querySelector(
          `[data-act="sample"][data-value="${sample}"]`,
        );
        window.opened = null;
        const start = performance.now();
        button.click();
        if (!window.opened || !(await window.opened))
          throw Error("No completed plan");
        const ms = performance.now() - start;
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
        const frames = performance.now() - start;
        await Promise.allSettled(
          document.getAnimations().map((a) => a.finished),
        );
        return {
          change: old === plate.id ? "same" : "switch",
          ms,
          frames,
          result: [
            plate.id,
            from,
            to,
            trip.m,
            trip.js,
            trip.legs,
            svg.getAttribute("viewBox"),
            svg.querySelector('[data-layer="trip"]').outerHTML,
            document.getElementById("tabbody").innerText,
          ],
        };
      },
      sample,
    );
    const key = [viewport.width, sample].join("/");
    const digest = sha(JSON.stringify(result));
    if (!expected.has(key)) expected.set(key, digest);
    assert.equal(digest, expected.get(key), `Route output changed for ${key}`);
    if (iteration >= warmup.length) {
      records.push({
        width: viewport.width,
        version,
        sample,
        change,
        ms,
        frames,
        digest,
      });
    }
  }
  await page.close();
  assert.deepEqual(errors, []);
}

try {
  for (const viewport of [
    { width: 1440, height: 956 },
    { width: 390, height: 800 },
  ]) {
    for (const version of [0, 1, 1, 0]) await run(viewport, version);
  }
  console.log(
    JSON.stringify({
      chromium: browser.version(),
      assets: sources.map((s) => s.sha256),
      records,
    }),
  );
} finally {
  await browser.close();
}
