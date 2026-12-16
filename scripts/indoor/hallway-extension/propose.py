"""Propose flat walks on an inset model face. Only check.ts can accept a proposal."""

import json, math, sys
from pathlib import Path
import numpy as np
import shapely as s
from shapely.ops import nearest_points
import networkx as nx
from functools import lru_cache

src, target = map(Path, sys.argv[1:3])


def load(key):
    return json.loads((src / (key + ".json")).read_text())


def polygon(g):
    polys = [s.make_valid(s.Polygon(x[0], x[1:])) for x in g]
    return s.union_all([s.set_precision(p, 1e-7) for p in polys if p.area > 1e-7])


shapes = load("shapes")
halves = load("halves")
rows = load("checked")["results"]


@lru_cache(None)
def face(c):
    return polygon(shapes[c])


def domain(q, allow):
    x, y = np.array([p[:2] for p in q["source"]]).T
    clip = s.box(x.min() - 11, y.min() - 11, x.max() + 11, y.max() + 11)
    others = [
        polygon(halves[q[t]]) for t in ("from", "to") if t in allow and halves[q[t]]
    ]
    union = s.union_all([s.intersection(face(q["cell"]), clip), *others])
    return s.set_precision(union, 0).buffer(0.000001, quad_segs=1)


def solve(q, z, width, margin):
    a, b = np.array([q["source"][0][:2], q["source"][-1][:2]])
    elev = q["source"][0][2]
    inside = z.buffer(-width, quad_segs=5)
    usable = z.buffer(0.000001)
    s.prepare(usable)

    def fits(a, b):
        return math.dist(a, b) > 0.00001 and usable.covers(
            s.LineString([a, b]).buffer(1 + margin, cap_style="flat")
        )

    if inside.is_empty:
        return

    def anchors(p):
        if inside.covers(s.Point(p)):
            return [p]
        x = np.array(nearest_points(s.Point(p), inside)[1].coords[0])
        h = x - p
        u = h / np.linalg.norm(h)
        angle = math.atan2(u[1], u[0])
        out = []
        for shift in [0, 4, -4, 12, -12, 22, -22, 35, -35]:
            r = angle + math.radians(shift)
            for dist in [max(np.linalg.norm(h) + 0.04, 1.12), 1.85, 2.9]:
                v = p + dist * np.array([math.cos(r), math.sin(r)])
                if inside.covers(s.Point(v)) and fits(p, v):
                    out.append(v)
                    break
        if fits(p, x):
            out.append(x)
        return out

    A, B = anchors(a), anchors(b)
    if not A or not B:
        return
    choices = []

    def take(ps):
        ps = [
            list(p)
            for i, p in enumerate(ps)
            if i == 0 or math.dist(p, ps[i - 1]) > 1e-7
        ]
        if any(
            np.dot(v - u, w - v) / math.dist(u, v) / math.dist(v, w) < -0.17
            for u, v, w in zip(np.array(ps), np.array(ps[1:]), np.array(ps[2:]))
        ):
            return
        cost = sum(math.dist(i, j) for i, j in zip(ps, ps[1:])) + 0.35 * len(ps)
        choices.append((cost, ps))

    for x in A:
        if fits(x, b):
            take([a, x, b])
        for y in B:
            if fits(x, y):
                take([a, x, y, b])
    for y in B:
        if fits(a, y):
            take([a, y, b])
    if not choices:
        for area in s.get_parts(inside):
            if not any(area.distance(s.Point(x)) < 1e-6 for x in A) or not any(
                area.distance(s.Point(y)) < 1e-6 for y in B
            ):
                continue
            coords = s.get_coordinates(area.simplify(0.018))
            seeds = np.array([*A, *B, *coords])
            seeds = np.unique(seeds.round(9), axis=0)
            if len(seeds) > 1400:
                seeds = s.get_coordinates(area.simplify(0.09))
            outer = area.buffer(0.022)
            s.prepare(outer)
            G = nx.Graph()
            for j, x in enumerate(seeds):
                if any(math.dist(x, y) < 1e-6 for y in A):
                    G.add_edge(-1, j, weight=math.dist(x, a))
                if any(math.dist(x, y) < 1e-6 for y in B):
                    G.add_edge(-2, j, weight=math.dist(x, b))
                if j == 0:
                    continue
                segs = s.linestrings(np.stack((np.tile(x, (j, 1)), seeds[:j]), axis=1))
                for k in np.where(s.covers(outer, segs))[0]:
                    G.add_edge(j, k, weight=math.dist(seeds[k], x) + 0.16)
            try:
                js = nx.shortest_path(G, -1, -2, weight="weight")[1:-1]
            except (nx.NetworkXNoPath, nx.NodeNotFound):
                continue
            ps = [a, *seeds[js], b]
            clipped = [ps[0]]
            while len(ps) > 1:
                j = next(
                    (j for j in range(len(ps) - 1, 0, -1) if fits(ps[0], ps[j])), None
                )
                if j is None:
                    break
                clipped.append(ps[j])
                ps = ps[j:]
            if len(ps) == 1:
                take(clipped)
    if not choices:
        return
    best = min(choices, key=lambda c: c[0])[1]
    return [[*p, elev] for p in best]


result = {}
for i, q in enumerate(rows):
    if q.get("points") and len(q["points"]) == 2:
        continue
    paths = []
    for sides in [[], ["from", "to"], ["from"], ["to"]]:
        if sides and any(not halves[q[t]] for t in sides) and len(sides) == 1:
            continue
        z = domain(q, sides)
        if any(z.distance(s.Point(q["source"][j][:2])) > 0.0001 for j in [0, -1]):
            continue
        for w, margin in [(1.1, 0.008), (1.033, 0.00001), (1.005, 0.0000001)]:
            p = solve(q, z, w, margin)
            if p and p not in paths:
                paths.append(p)
    if paths:
        result[q["id"]] = paths
    print(i + 1, len(result), q["cell"], len(paths), flush=True)
target.write_text(json.dumps(result))
