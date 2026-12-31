// Sync only the reviewed compiled public entries so a restored checkout can
// build offline. No datasets, authoring inputs or app imports belong here.
import { access, copyFile, mkdir, readFile } from "node:fs/promises";
import process from "node:process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../", import.meta.url));
const source = resolve(process.argv[2] ?? resolve(root, "../geo-toolkit"));
const output = resolve(root, "app/indoor-project/vendor/geo-toolkit");
const pkg = JSON.parse(await readFile(resolve(source, "package.json"), "utf8"));
const entries = [
  "local-scene",
  "indoor/index",
  "indoor/controls",
  "indoor/rendering",
  "indoor/scene-buffer",
  "indoor/scene-mesh",
  "indoor/scene-motion",
  "indoor/scene-route",
  "indoor/routing",
  "indoor/provider",
  "indoor/outdoor",
  "indoor/accessibility",
  "indoor/directory",
  "indoor/geometry",
  "indoor/guide",
  "indoor/floors",
  "indoor/journey",
  "indoor/providers/openindoormaps",
  "indoor/tracker",
  "internal/xml",
];
if (
  pkg.name !== "@pgmaps/geo-toolkit" ||
  pkg.license !== "MIT" ||
  pkg.exports["./local-scene"]?.default !== "./dist/local-scene.js" ||
  pkg.exports["./indoor"]?.default !== "./dist/indoor/index.js" ||
  pkg.exports["./indoor/rendering"]?.default !== "./dist/indoor/rendering.js"
)
  throw new Error(
    "Expected a GeoToolkit build exporting the indoor engine and renderer",
  );
const files = entries.flatMap((entry) => [entry + ".js", entry + ".d.ts"]);
const notices = [
  "LICENSE",
  "LICENSE-OpenIndoorMaps.txt",
  "NOTICE-OpenIndoorMaps.md",
];
// Check the whole build before replacing any part of the bundled engine.
const inputs = [...files, ...notices].map((file) => ({
  input: resolve(source, notices.includes(file) ? "" : "dist", file),
  target: resolve(output, file),
}));
await Promise.all(inputs.map(({ input }) => access(input)));
for (const { input, target } of inputs) {
  await mkdir(dirname(target), { recursive: true });
  await copyFile(input, target);
}
