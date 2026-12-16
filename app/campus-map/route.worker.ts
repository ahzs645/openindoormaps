import raw from "./network.json?raw";
import { makeCentralSolver, type CentralRequest } from "./solve";
const calculate = makeCentralSolver(JSON.parse(raw));
globalThis.addEventListener(
  "message",
  ({ data }: MessageEvent<CentralRequest>) => {
    try {
      globalThis.postMessage(calculate(data));
    } catch {
      globalThis.postMessage({
        error: "The central route did not pass its data checks.",
      });
    }
  },
);
