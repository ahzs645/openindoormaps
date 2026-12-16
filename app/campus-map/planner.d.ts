import type { CentralData } from "./solve";
import type { CampusProfile } from "../indoor-project/campus-link";

/** Typed surface used by the ordinary-walking adapter. The engine itself
 * is copied verbatim from the desktop atlas at build time. */
export function createPlanner(data: CentralData): {
  journey(
    from: number,
    to: number,
    options: {
      mode: CampusProfile;
      closed: string[];
      avoidSills?: boolean;
      measured?: boolean;
    },
  ): {
    vs: number[];
    js: number[];
    m: number;
    flags: string[];
    sills: [number, number][];
    doors: number[];
    local: boolean;
    campusViaUncertainLift?: boolean;
    access: string[];
    options: number[];
    measured: number[];
  } | null;
};
