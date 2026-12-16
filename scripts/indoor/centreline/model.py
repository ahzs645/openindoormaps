"""Shared geometry for proposals. All model-space coordinates are in feet."""

import sys, json, math, hashlib, itertools, os
from collections import defaultdict, Counter
from functools import lru_cache
from pathlib import Path
import networkx as nx
import numpy as np
import shapely as sh

base = Path(os.environ["CENTRE_WORK"])
prior = Path(os.environ["HALLWAY_BASE"])


def read(name):
    return json.loads(Path(name).read_bytes())


def out(name, v):
    (base / name).write_text(
        json.dumps(v, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    )


def load(name):
    return read(base / (name + ".json"))


def compact(x):
    return json.dumps(x, separators=(",", ":"), ensure_ascii=False)


def sha(f):
    return hashlib.sha256(Path(f).read_bytes()).hexdigest()


def xy(p):
    return (p[0], p[1])


def poly(g):
    if not g or len(g[0]) < 3:
        return sh.Polygon([])
    p = sh.Polygon(g[0], [q for q in g[1:] if len(q) > 2])
    return p if p.is_valid else p.buffer(0)


def area(faces):
    return sh.union_all([poly(r) for r in faces]).buffer(0)


net = read(prior / "network.json")
assert (
    net["source"] == load("evidence")["sourceHash"]
    and net["arcs"] == load("evidence")["arcHash"]
)
links = net["links"]
verts = [json.loads(v) for v in net["vertices"]]
pos = list(map(tuple, net["positions"]))
levels = load("levels")
fl = {l["elevationFeet"]: l["name"].split()[-1] for l in levels}
native = {l["elevationFeet"]: l["id"] for l in levels}
edges = {e["id"]: e for e in load("edges")}
nodes = {n["id"]: n for n in load("nodes")}
records = {r["k"]: r for r in load("rooms")}
eligible = set(load("evidence")["eligible"])
doors = {q[0]: q for q in load("doors")}
caps = {tuple(json.loads(k)): v for k, v in load("caps").items()}
faces = {q[0]: q for q in load("faces")}
bodies = defaultdict(list)
for r in records.values():
    if not r["ok"]:
        bodies[r["id"]].append(poly(r["poly"]))
for lev, zones in load("zones"):
    bodies[lev].extend(poly(p) for p in zones)
trees = {k: sh.STRtree(v) for k, v in bodies.items()}
spans = read(prior / "spans.json")
branches = read(prior / "branches.json")["branches"]
terminals = {i: v[0] for i, v in enumerate(verts) if len(v) == 1}
for i, v in enumerate(verts):
    if v[0] == "hallway-entrance":
        terminals[i] = next(
            q["terminal"] for q in branches if q["from"] == net["vertices"][i]
        )
fixed = {pos[i] for i in terminals}
term = defaultdict(set)
for i, name in terminals.items():
    term[pos[i]].add(name)


def edgeCell(l):
    u, v, k, e, o, m, p = l
    if k != "walk":
        return None
    if o == 2:
        return spans[int(e.split("-")[-1])]["cell"]
    if o == 3:
        return next(b["cell"] for b in branches if b["from"] == net["vertices"][u])
    if e in eligible:
        return edges[e].get("nativeCellId")


cell = [edgeCell(q) for q in links]
geometries = [list(map(tuple, l[6])) for l in links]
seen = defaultdict(set)
vertexIDs = defaultdict(set)
for i, q in enumerate(pos):
    vertexIDs[q].add(i)
for j, pts in enumerate(geometries):
    for point in pts:
        seen[point].add(cell[j])
    if cell[j] is None or links[j][4] == 3:
        fixed.update(pts)
fixed.update(q for q, k in seen.items() if len(k) > 1)
adj = defaultdict(set)
inc = defaultdict(set)
segment = defaultdict(set)


def pair(a, b):
    return (a, b) if a < b else (b, a)


for i, ps in enumerate(geometries):
    for p in ps:
        inc[p].add(i)
    for a, b in zip(ps, ps[1:]):
        if a == b:
            continue
        adj[a].add(b)
        adj[b].add(a)
        segment[pair(a, b)].add(i)
guide = set(adj) - fixed
for p in list(guide):
    if not all(cell[j] for j in inc[p]):
        fixed.add(p)
        guide.remove(p)


def cid(p):
    return next(iter(seen[p]))


def classify(i):
    u, v, k, e, o, l, p = links[i]
    for t in [u, v]:
        key = verts[t][0]
        if key in nodes:
            return nodes[key]["building"]
    if e in edges:
        return nodes[edges[e]["from"]]["building"]
    for pt in (pos[u], pos[v]):
        for j in sorted(inc[pt]):
            ref = links[j][3]
            if ref in edges:
                return nodes[edges[ref]["from"]]["building"]
    return "?"


@lru_cache(None)
def domain(c):
    g = area(faces[c][3])
    level = native[faces[c][2]]
    masks = [bodies[level][j] for j in trees[level].query(g, predicate="intersects")]
    if masks:
        g = g.difference(sh.union_all(masks))
    sh.prepare(g)
    return g


@lru_cache(None)
def bounds(c, ends):
    g = domain(c)
    if ends:
        g = sh.union_all(
            [g] + [area(caps[(c, end)]) for end in ends if (c, end) in caps]
        )
    h = g.buffer(1e-7, quad_segs=1)
    sh.prepare(h)
    return h


def dist(a, b):
    return math.hypot(b[0] - a[0], b[1] - a[1])


def vec(a, b):
    return b[0] - a[0], b[1] - a[1]


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1]


def unit(a, b):
    d = max(dist(a, b), 1e-12)
    return (b[0] - a[0]) / d, (b[1] - a[1]) / d


def along(p, d, t):
    return (p[0] + d[0] * t, p[1] + d[1] * t, p[2])


def deviation(a, b, p):
    d = unit(a, b)
    return abs((p[0] - a[0]) * d[1] - (p[1] - a[1]) * d[0])


@lru_cache(250000)
def strip(c, a, b, ends=()):
    if dist(a, b) < 1e-8:
        return False
    return bool(
        sh.covers(
            bounds(c, ends), sh.LineString([xy(a), xy(b)]).buffer(1, cap_style="flat")
        )
    )


@lru_cache(100000)
def corner(c, p):
    return bool(
        sh.covers(bounds(c, ()), sh.box(p[0] - 1, p[1] - 1, p[0] + 1, p[1] + 1))
    )


if __name__ == "__main__":
    print(
        "lines",
        len(segment),
        "guide pts",
        len(guide),
        "fixed",
        len(fixed),
        "movable",
        Counter(len(adj[p]) for p in guide),
        "cells",
        len(set(cell)),
    )
    print(
        "branches",
        Counter(len([q for q in adj[p] if q in guide]) for p in fixed if p in term),
    )
    print("building", Counter(classify(i) for i in range(len(links))))
    print(
        "spine by floor",
        Counter(
            (classify(j), fl[pts[0][2]])
            for j, pts in enumerate(geometries)
            if any(p in guide for p in pts)
        ),
    )
    print(
        "nondoor guides", Counter(len([q for q in adj[p] if q in guide]) for p in guide)
    )
    print(
        "distance to door",
        Counter(
            int(dist(p, q)) for p in guide for q in adj[p] if q in fixed
        ).most_common(13),
    )
