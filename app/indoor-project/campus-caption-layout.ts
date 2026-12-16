import type { LabelBox } from "./roof-label-layer";
import { roofLabelCollides } from "./roof-label-layer";

/** Only the visible central paths matter. Precompute Mercator positions when
 * the displayed floor changes, then project with the current camera. */
export type MapPoint = { x: number; y: number; z: number };
export type Stroke = {
  a: MapPoint;
  b: MapPoint;
  priority: 1 | 2 | 3;
};
export type ScreenStroke = {
  x: number;
  y: number;
  u: number;
  v: number;
  priority: Stroke["priority"];
};

/** Keep crossings even when both ends are outside the viewport. Project the
 * part in front of the camera rather than reflecting a hidden endpoint. */
export function projectStrokes(
  lines: readonly Stroke[],
  m: ArrayLike<number>,
  width: number,
  height: number,
) {
  const out: ScreenStroke[] = [];
  if (width <= 0 || height <= 0) return out;
  const halfX = width / 2,
    halfY = height / 2;
  for (const { a, b, priority } of lines) {
    let w0 = m[3] * a.x + m[7] * a.y + m[11] * a.z + m[15];
    let w1 = m[3] * b.x + m[7] * b.y + m[11] * b.z + m[15];
    let x0 = m[0] * a.x + m[4] * a.y + m[8] * a.z + m[12];
    let x1 = m[0] * b.x + m[4] * b.y + m[8] * b.z + m[12];
    let y0 = m[1] * a.x + m[5] * a.y + m[9] * a.z + m[13];
    let y1 = m[1] * b.x + m[5] * b.y + m[9] * b.z + m[13];
    const z0 = m[2] * a.x + m[6] * a.y + m[10] * a.z + m[14];
    const z1 = m[2] * b.x + m[6] * b.y + m[10] * b.z + m[14];
    let lo = 0,
      hi = 1;
    const near0 = w0 + z0,
      near1 = w1 + z1,
      far0 = w0 - z0,
      far1 = w1 - z1;
    if ((near0 < 0 && near1 < 0) || (far0 < 0 && far1 < 0)) continue;
    if (near0 < 0) lo = near0 / (near0 - near1);
    else if (near1 < 0) hi = near0 / (near0 - near1);
    if (far0 < 0) lo = Math.max(lo, far0 / (far0 - far1));
    else if (far1 < 0) hi = Math.min(hi, far0 / (far0 - far1));
    if (hi < lo) continue;
    if (lo > 0 || hi < 1) {
      const dx = x1 - x0,
        dy = y1 - y0,
        dw = w1 - w0;
      x1 = x0 + hi * dx;
      y1 = y0 + hi * dy;
      w1 = w0 + hi * dw;
      x0 += lo * dx;
      y0 += lo * dy;
      w0 += lo * dw;
    }
    if (!(w0 > 0 && w1 > 0)) continue;
    const x = (1 + x0 / w0) * halfX,
      y = (1 - y0 / w0) * halfY,
      u = (1 + x1 / w1) * halfX,
      v = (1 - y1 / w1) * halfY;
    if (
      !Number.isFinite(x + y + u + v) ||
      Math.max(x, u) < -6 ||
      Math.max(y, v) < -6 ||
      Math.min(x, u) > width + 6 ||
      Math.min(y, v) > height + 6
    )
      continue;
    out.push({ x, y, u, v, priority });
  }
  return out;
}

/** Slab intersection. A diagonal can pass the corner of a label without
 * touching it even when the two bounding rectangles overlap. */
export function coversLine(b: LabelBox, s: ScreenStroke) {
  const { x, y, u, v, priority } = s;
  const pad = priority === 3 ? 4 : priority;
  const left = b.left - pad,
    top = b.top - pad,
    right = b.right + pad,
    bottom = b.bottom + pad;
  if (
    (x < left && u < left) ||
    (x > right && u > right) ||
    (y < top && v < top) ||
    (y > bottom && v > bottom)
  )
    return false;
  if (x === u || y === v) return true;
  const a = (left - x) / (u - x),
    c = (right - x) / (u - x);
  const d = (top - y) / (v - y),
    e = (bottom - y) / (v - y);
  return (
    Math.max(0, Math.min(a, c), Math.min(d, e)) <=
    Math.min(1, Math.max(a, c), Math.max(d, e))
  );
}

/** Keep the badge touching its route end, clear of adjacent stair and ramp
 * buttons even when the two stations project onto the same screen point. */
export function placeEndpoint(
  x: number,
  y: number,
  w: number,
  h: number,
  width: number,
  height: number,
  blocked: LabelBox[],
  strokes: readonly ScreenStroke[],
) {
  const candidate = (dx: number, dy: number) => ({
    dx,
    dy,
    box: {
      left: x + dx - 1,
      right: x + dx + w + 1,
      top: y + dy - 1,
      bottom: y + dy + h + 1,
    },
  });
  const inside = (b: LabelBox) =>
    b.left >= 0 &&
    b.right <= width &&
    b.top >= 0 &&
    b.bottom <= height &&
    !roofLabelCollides(b, blocked);
  const normal = candidate(-w / 2, -h * 0.82);
  if (inside(normal.box)) return normal;
  // Try the other sides of the endpoint first. If it coincides with a
  // landing, a short leader can bridge the pin without hiding its arrow.
  let fallback;
  for (const gap of [0, 5, 11]) {
    for (const [dx, dy] of [
      [-w / 2, -h - gap],
      [-w / 2, gap],
      [gap, -h / 2],
      [-w - gap, -h / 2],
    ]) {
      const choice = candidate(dx, dy);
      if (!inside(choice.box)) continue;
      const hits = strokes.some(
        (line) => line.priority === 3 && coversLine(choice.box, line),
      );
      if (!hits) return choice;
      fallback ??= choice;
    }
  }
  return fallback ?? normal;
}

type Placement = {
  dx: number;
  dy: number;
  box: LabelBox;
  rank: number;
  hits: number;
  stem?: LabelBox;
};
/** The landing itself stays fixed. Move only its caption, preserving the
 * route before the ordinary hall, and the hall before short door branches. */
export function placeCaption(
  x: number,
  y: number,
  w: number,
  h: number,
  width: number,
  height: number,
  blocked: LabelBox[],
  leftFirst: boolean,
  strokes: readonly ScreenStroke[],
): Placement | undefined {
  if (!(w > 0 && h > 0)) return;
  const centered = Math.max(3 - x, Math.min(-w / 2, width - x - w - 3));
  const near = leftFirst ? -12 - w : 12,
    far = leftFirst ? 12 : -12 - w;
  const high = -12 - h;
  const positions = [
    [near, -h / 2],
    [far, -h / 2],
    [near, 12],
    [near, high],
    [far, 12],
    [far, high],
    [centered, high],
    [centered, 12],
    ...[-h / 2 - 6, -h / 2 + 6, -h - 2, 2, -h / 2 - 8, -h / 2 + 8].flatMap(
      (offset) => [
        [near, offset],
        [far, offset],
      ],
    ),
    [10, -9 - h],
    [-10 - w, -9 - h],
    [10, 9],
    [-10 - w, 9],
    ...[0, 0.25, 0.75, 1, 0.1, 0.9, 0.4, 0.6].flatMap((f) => [
      [-w * f, high],
      [-w * f, 12],
      // Tilted views sometimes leave a strip just two pixels farther
      // from the pin between two guide lines.
      [-w * f, -14 - h],
      [-w * f, 14],
    ]),
  ];
  let best: Placement | undefined;
  for (const [dx, dy] of positions) {
    const box = {
      left: x + dx - 2,
      top: y + dy - 2,
      right: x + dx + w + 2,
      bottom: y + dy + h + 2,
    };
    if (
      box.left < 0 ||
      box.top < 0 ||
      box.right > width ||
      box.bottom > height ||
      roofLabelCollides(box, blocked)
    )
      continue;
    let rank = 0;
    let hits = 0;
    // Rank by the most important obstructed stroke first, then by count.
    // A collection of door stubs can never outweigh a selected itinerary.
    for (const s of strokes) {
      if (!coversLine(box, s)) continue;
      rank = Math.max(rank, s.priority);
      hits++;
      if (
        best &&
        (rank > best.rank || (rank === best.rank && hits >= best.hits))
      )
        break;
    }
    if (!best || rank < best.rank || (rank === best.rank && hits < best.hits))
      best = { dx, dy, box, rank, hits };
    if (rank === 0) break;
  }
  return best;
}

/** A short leader can reach an empty strip under a switchback.
 * Try this only when neither nearby placement fits. A leader can never
 * cross a different line, another label or a map control. As a last
 * resort in navigation only, text may sit on an unselected guide. */
export function placeWithLeader(
  x: number,
  y: number,
  w: number,
  h: number,
  width: number,
  height: number,
  blocked: LabelBox[],
  strokes: readonly ScreenStroke[],
  allowGuideOverlap = false,
): Placement | undefined {
  if (!(w > 0 && h > 0) || w + 6 > width) return;
  const clear = (b: LabelBox, caption = false) =>
    b.left >= 0 &&
    b.top >= 0 &&
    b.right <= width &&
    b.bottom <= height &&
    !roofLabelCollides(b, blocked) &&
    !strokes.some(
      (s) =>
        (!caption || !allowGuideOverlap || s.priority === 3) &&
        coversLine(b, s),
    );
  for (const gap of [16, 20, 24, 28, 32, 36, 40, 44, 48, 52]) {
    for (const below of [true, false]) {
      const sign = below ? 1 : -1;
      const end = y + sign * gap;
      const stem = {
        left: x - 1,
        right: x + 1,
        top: below ? y + 10 : end,
        bottom: below ? end : y - 10,
      };
      if (!clear(stem)) continue;
      const dy = below ? gap : -gap - h;
      for (const f of [0.5, 0.75, 0.25, 0.9, 0.1, 0.6, 0.4, 0.8, 0.2]) {
        const dx = Math.max(3 - x, Math.min(-w * f, width - w - x - 3));
        if (dx > -5 || dx + w < 5) continue;
        const box = {
          left: x + dx - 2,
          top: y + dy - 2,
          right: x + dx + w + 2,
          bottom: y + dy + h + 2,
        };
        if (clear(box, true))
          return {
            dx,
            dy,
            box,
            stem,
            rank: allowGuideOverlap ? 2 : 0,
            hits: 0,
          };
      }
    }
    for (const right of [true, false]) {
      const end = x + (right ? gap : -gap);
      const stem = {
        top: y - 1,
        bottom: y + 1,
        left: right ? x + 10 : end,
        right: right ? end : x - 10,
      };
      if (!clear(stem)) continue;
      const dx = right ? gap : -w - gap;
      for (const f of [0.5, 0.75, 0.25, 0.9, 0.1, 0.6, 0.4, 0.8, 0.2]) {
        const dy = Math.max(3 - y, Math.min(-h * f, height - h - y - 3));
        if (dy > -4 || dy + h < 4) continue;
        const box = {
          left: x + dx - 2,
          top: y + dy - 2,
          right: x + dx + w + 2,
          bottom: y + dy + h + 2,
        };
        if (clear(box, true))
          return {
            dx,
            dy,
            box,
            stem,
            rank: allowGuideOverlap ? 2 : 0,
            hits: 0,
          };
      }
    }
  }
}
