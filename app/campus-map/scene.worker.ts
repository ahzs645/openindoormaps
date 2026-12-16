import { gunzipSync } from "fflate";
import { bytesToHex } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { decodeScene } from "./scene-data";

globalThis.addEventListener(
  "message",
  async ({ data }: MessageEvent<{ url: string; hash: string }>) => {
    try {
      const response = await fetch(data.url, { mode: "same-origin" });
      if (!response.ok) throw new Error("Missing drawing");
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytesToHex(sha256(bytes)) !== data.hash)
        throw new Error("Drawing checksum mismatch");
      const scene = decodeScene(gunzipSync(bytes));
      globalThis.postMessage(scene, {
        transfer: [
          scene.indices.buffer,
          scene.colors.buffer,
          scene.positions.buffer,
        ],
      });
    } catch {
      globalThis.postMessage(null);
    }
  },
);
