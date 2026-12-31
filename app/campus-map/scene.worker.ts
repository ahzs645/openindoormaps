import { gunzipSync, strFromU8 } from "fflate";
import { bytesToHex } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { decodeScene } from "./scene-data";

// The detailed atlas and the simplified floors use the same checked
// transport. Only the atlas takes an already validated navigation handoff.
type DrawingRequest = { url: string; hash: string; handoff?: string };

globalThis.addEventListener(
  "message",
  async ({ data }: MessageEvent<DrawingRequest>) => {
    try {
      const response = await fetch(data.url, { mode: "same-origin" });
      if (!response.ok) throw new Error("Missing drawing");
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytesToHex(sha256(bytes)) !== data.hash)
        throw new Error("Drawing checksum mismatch");
      const unpacked = gunzipSync(bytes);
      const { handoff } = data;
      if (handoff !== undefined) {
        const html = strFromU8(unpacked);
        const key = "/*CAMPUS_HANDOFF*/location.hash";
        const parts = html.split(key);
        if (parts.length !== 2) throw new Error("Incompatible viewer");
        // A Blob avoids copying the archive through React and a
        // multi-megabyte srcdoc attribute on the UI thread.
        globalThis.postMessage(
          new Blob([parts[0], handoff, parts[1]], {
            type: "text/html;charset=utf-8",
          }),
        );
        return;
      }
      const scene = decodeScene(unpacked);
      globalThis.postMessage(scene, {
        transfer: [
          scene.indices.buffer,
          scene.colors.buffer,
          scene.positions.buffer,
          ...(scene.bounds ? [scene.bounds.buffer] : []),
        ],
      });
    } catch {
      globalThis.postMessage(null);
    }
  },
);
