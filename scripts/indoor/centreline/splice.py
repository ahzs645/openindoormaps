"""Join a new link to a crossed public run instead of drawing through it."""

from fit import *
from shapely.geometry import Point, LineString

plan = load("geometry")
M = {tuple(p): tuple(q) for p, q in plan["moves"]}


def loc(p):
    return M.get(p, p)


def updated(i):
    ps = (
        [loc(p) for p in geometries[i]]
        if i in changed
        else list(map(tuple, links[i][-1]))
    )
    return [p for j, p in enumerate(ps) if j == 0 or p != ps[j - 1]]


changed = set(plan["changed"])
seams = [
    r
    for r in load("seam-checks")
    if not r["failures"] and r["joinedSlab"] and not r["reviewOnly"]
]
entries = []
for u, v, c, key in plan["extra"]:
    assert owner(u) == owner(v) == key and records[key]["ok"] and comp[u] != comp[v]
    entries.append([u, v, c, key, "span", [pos[u], pos[v]]])
for r in seams:
    u, v, c = r["u"], r["v"], r["c"]
    assert owner(u) == owner(v) and records[owner(u)]["ok"] and comp[u] != comp[v]
    assert nodes[r["node"]]["roomKey"] == owner(u)
    entries.append([u, v, c, owner(u), "seam", list(map(tuple, r["pts"]))])


def intersections(u, v, c, key, kind, path):
    assert loc(pos[u]) == path[0] and loc(pos[v]) == path[-1]
    l = LineString([xy(p) for p in path])
    crosses = []
    for i, link in enumerate(links):
        if cell[i] != c or link[5] < 1e-7:
            continue
        r = LineString([xy(p) for p in updated(i)])
        if not l.crosses(r):
            continue
        pts = [
            p
            for p in sh.get_parts(l.intersection(r))
            if min(l.project(p), l.length - l.project(p)) > 1e-6
        ]
        if not pts:
            continue
        assert len(pts) == 1
        pt = pts[0]
        assert pt.geom_type == "Point"
        d = l.project(pt)
        if min(d, l.length - d) < 1e-6:
            continue
        assert link[2] == "walk" and link[4] != 2
        assert key in (owner(link[0]), owner(link[1]))
        assert comp[link[0]] in (comp[u], comp[v])
        crosses.append([d, i, (pt.x, pt.y, path[0][2]), comp[link[0]] == comp[u]])
    return sorted(crosses)


if __name__ == "__main__":
    tasks = []
    rows = []
    for u, v, c, key, kind, path in entries:
        cross = intersections(u, v, c, key, kind, path)
        print("join", u, v, c, kind, cross)
        assert len({(r[0], r[3]) for r in cross}) == len({r[0] for r in cross})
        # A loop back through the starting component is unnecessary.
        left = next((r for r in reversed(cross) if r[3]), None)
        right = next((r for r in cross if not r[3]), None)
        if left and right:
            assert left[0] < right[0]
        for item in [left, right]:
            if not item:
                continue
            _, j, t, _ = item
            tasks.append(sq(c, t))
            ps = updated(j)
            a, b = min(
                zip(ps, ps[1:]),
                key=lambda ab: sh.distance(LineString(list(map(xy, ab))), Point(xy(t))),
            )
            assert min(dist(t, a), dist(t, b)) > 0.0001
            # Where possible join the spine at an existing junction next to
            # the crossing (avoids introducing a short second approach).
            for p in [a, b]:
                ends = ends_for(c, p, t)
                tasks.append(trial(c, p, t, ends))
        proposed = path.copy()
        if left:
            proposed[0] = left[2]
        if right:
            proposed[-1] = right[2]
        if left or right:
            for i, (a, b) in enumerate(zip(proposed, proposed[1:])):
                if kind == "seam" and not i:
                    assert path[:2] == proposed[:2]
                    continue
                tasks.extend([trial(c, a, b, (), "gap"), trial(c, a, b)])
        rows.append(
            dict(
                u=u,
                v=v,
                cell=c,
                room=key,
                kind=kind,
                path=proposed,
                left=left,
                right=right,
            )
        )
    result = proof(tasks)
    for t, r in zip(tasks, result):
        if r != "pass":
            print("failed", r, t)
    assert all(r == "pass" for r in result)
    out("splices.json", rows)
    out("splice-tests.json", tasks)
    out("splice-tests.json.checked", load("last-receipt"))
