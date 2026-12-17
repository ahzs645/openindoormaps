import { defineConfig } from "vite";

// A relocatable visitor module. Keep floor binaries separate so a host reads
// only the floors it visits. The routing graph stays in the on-demand worker.
export default defineConfig({
  base: "./",
  publicDir: false,
  resolve: { tsconfigPaths: true },
  build: {
    outDir: "build/campus",
    assetsInlineLimit: 0,
    rollupOptions: {
      input: "app/campus-map/embed.ts",
      preserveEntrySignatures: "strict",
      output: {
        entryFileNames: "campus.js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
