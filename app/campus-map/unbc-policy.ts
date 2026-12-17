// Visitor policy for this campus. Source IDs, wording, landing identities
// and strict exclusions belong to the venue, never to the routing library.
import { rotundaWalkway } from "../indoor-project/campus-link";
import type { IndoorPolicy } from "../indoor-project/vendor/geo-toolkit/indoor/index.js";
export const walkingPolicy: IndoorPolicy = {
  strictExclusions: ["low", "shutter", "03-1101"],
  maxGradePercent: 100 / 12,
  maxGapMm: 2,
  minWidthMetres: 0.9,
};
export const walkway = {
  ...rotundaWalkway,
  number: "04-445",
  level: 402_367,
  moved: "This walkway has changed. Check the current Floor 4 map.",
  blocked:
    "This location is marked non-walkable. Choose 04-445 walkway for the Rotunda hall.",
  notice:
    "04-445 is a landmark on the Floor 4 Rotunda walkway. Stay beside the floor opening.",
};
export const volumeNotice =
  "06-213 is above the seats here. Select the Floor 2 theatre entrance separately.";
export const stopNotices = new Map([
  [
    "10-1513",
    "10-1513 refers to the Floor 1 approach to 10-S103. Stop outside the stair door.",
  ],
]);
export const roleNotices = new Map([
  [
    "Upper hall stop",
    "Stop in the upper hall. The slopes to 07-239 are steep and excluded.",
  ],
]);
export const transferNotices = new Map([
  [
    "1620957",
    "Check both landings on the six curved steps into Building 08. The ramp is beside the stairs.",
  ],
  [
    "1949419",
    "Check that door 1948987 opens at the foot of the six side steps into 08-S101. Both landings are on Floor 1.",
  ],
  ["1644499", "Check the west steps and both landings in Building 09."],
]);
export const thresholdFlags = new Map([
  [1_908_600, "05-306"],
  [1_951_047, "1951047"],
  [2_315_416, "2315416"],
]);
export const thresholdLabels = new Map([[2_463_762, " at 08-216"]]);
export const caution = new Map([
  ["03-1101", "Confirm passage through 03-1101 before using this door."],
  ["05-306", "The 05-306 bridge has a 50 mm threshold at door 1908600."],
  ["1951047", "The west entrance to Building 09 has a 50 mm threshold."],
  ["2315416", "Door 2315416 has a modeled 50 mm threshold."],
  ["shutter", "Check that the cafeteria shutter is open."],
  ["low", "Check for low obstructions and raised thresholds."],
]);
