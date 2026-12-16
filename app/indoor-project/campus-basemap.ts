import type { StyleSpecification } from "maplibre-gl";
// This background and the font files are served by the local package.
// Online street tiles remain an explicit choice in the visitor view.
const emptyStyle: StyleSpecification = {
  version: 8,
  glyphs: `${import.meta.env.BASE_URL}glyphs/{fontstack}/{range}.pbf`,
  sources: {},
  layers: [
    {
      id: "background",
      type: "background",
      paint: { "background-color": "#f4f3ef" },
    },
  ],
};
export const blankStyles = { light: emptyStyle, dark: emptyStyle };
