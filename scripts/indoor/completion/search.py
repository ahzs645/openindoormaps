"""Search full-width public regions across disjoint graph fragments.
Numerical buffering only nominates paths for exact model replay."""

from consider import *
from shapely.geometry import Point, LineString
from shapely import get_parts


def routes(c, part, A, Bs):
    z = p[A[0]][2]
    G = nx.Graph()
    T = set()
    for s in [1.03, 1.45, 1.65, 2.2]:
        sub = m.domain(c).buffer(-s, quad_segs=3).simplify(0.09)
        for section in get_parts(sub):
            if not section.intersects(part):
                continue
            for ring in [section.exterior, *list(section.interiors)]:
                for x, y in ring.coords:
                    if part.distance(Point(x, y)) < 0.15 and m.corner(c, (x, y, z)):
                        T.add((x, y, z))
    Ps = sorted(A + Bs)
    for a in Ps:
        for b in Ps:
            x = (p[a][0], p[b][1], z)
            if part.contains(Point(x[:2])) and m.corner(c, x):
                T.add(x)
        for deg in range(0, 360, 30):
            for radius in [1.35, 2.2, 3.1]:
                x = m.along(
                    p[a],
                    (math.cos(math.radians(deg)), math.sin(math.radians(deg))),
                    radius,
                )
                if part.contains(Point(x[:2])) and m.corner(c, x):
                    T.add(x)
                    break
    # First test direct and one-turn candidates. A visibility search handles the bends.
    opts = []
    for a in A:
        for b in Bs:
            if math.dist(p[a], p[b]) < 0.01 or math.dist(p[a], p[b]) > 135:
                continue
            aa, bb = points(a), points(b)
            if m.strip(c, aa, bb, ends(c, a, b)):
                opts.append((m.dist(aa, bb), a, b, [aa, bb]))
                continue
            count = 0
            for t in sorted(T, key=lambda q: m.dist(aa, q) + m.dist(q, bb)):
                if min(m.dist(aa, t), m.dist(t, bb)) < 0.08:
                    continue
                if m.strip(c, aa, t, ends(c, a)) and m.strip(c, t, bb, ends(c, b)):
                    opts.append((m.dist(aa, t) + m.dist(t, bb) + 2, a, b, [aa, t, bb]))
                    count += 1
                    if count >= 3:
                        break
    if not opts and len(T) < 650:
        T = sorted(T)
        for a in Ps:
            for t in T:
                if m.dist(points(a), t) < 0.08:
                    continue
                if m.strip(c, points(a), t, ends(c, a)):
                    G.add_edge(a, t, w=m.dist(points(a), t) + 2)
        for a, b in itertools.combinations(T, 2):
            if m.dist(a, b) > 0.05 and m.strip(c, a, b):
                G.add_edge(a, b, w=m.dist(a, b) + 2)
        for a in A:
            for b in Bs:
                if a not in G or b not in G or not nx.has_path(G, a, b):
                    continue
                line = nx.shortest_path(G, a, b, weight="w")
                if any(isinstance(x, int) for x in line[1:-1]):
                    continue
                ps = [points(a)] + line[1:-1] + [points(b)]
                opts.append((length(ps) / 0.3048 + 2 * (len(ps) - 2), a, b, ps))
    return sorted(opts)


if __name__ == "__main__":
    ts = []
    rows = []
    for c, us in C.items():
        if len({comp[i] for i in us}) == 1:
            continue
        extras = {
            j
            for n, j in coord.items()
            if (c, n) in m.caps and rooms[nd[n]["roomKey"]]["ok"]
        }
        for part in get_parts(m.domain(c).buffer(-1.03, quad_segs=3)):
            if part.area < 3:
                continue
            groups0 = defaultdict(list)
            for j in sorted((us | extras) - fixed):
                if part.distance(Point(p[j][:2])) < 1.3:
                    groups0[comp[j]].append(j)
            for i, j in itertools.combinations(sorted(groups0), 2):
                if (i, j) == (0, 10):
                    continue
                opts = routes(c, part, groups0[i], groups0[j])
                print(
                    "component pair",
                    c,
                    i,
                    j,
                    len(opts),
                    str(opts[:1])[:160],
                    flush=True,
                )
                for _, a, b, path in opts[:30]:
                    checks = []
                    for f, (u, w) in enumerate(zip(path, path[1:])):
                        cap = ends(
                            c,
                            *([a] if not f else []),
                            *([b] if f == len(path) - 2 else [])
                        )
                        checks.append(len(ts))
                        ts.append([c, u, w, cap, "path"])
                        if not cap:
                            checks.append(len(ts))
                            ts.append([c, u, w, [], "gap"])
                    for x, y, z in path[1:-1]:
                        checks.append(len(ts))
                        ts.append([c, [x - 1, y, z], [x + 1, y, z], [], "corner"])
                    rows.append([a, b, c, path, checks])
    save("detours.json", rows)
    status = proof(ts, "detour-tests")
    save(
        "passed-paths.json",
        [row for row in rows if all(status[j] == "pass" for j in row[-1])],
    )
    print(
        "passes",
        Counter(
            (comp[a], comp[b]) for a, b, c, path, checks in read("passed-paths.json")
        ),
    )
