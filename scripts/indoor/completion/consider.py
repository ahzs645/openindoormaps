from data import *
import model as m
import shapely as sh
import numpy as np
from scipy.spatial import cKDTree
from bench import make, flat

C = defaultdict(set)
term = defaultdict(set)
for t, i in coord.items():
    term[i].add(t)
cells = defaultdict(set)
for j, (a, b, k, s, o, w, ps) in enumerate(l):
    if k != "walk" or o >= 3 or s not in e or s not in eligible:
        continue
    cell = e[s].get("nativeCellId")
    if cell not in m.faces or eligible[s]["r"] or eligible[s]["p"]:
        continue
    C[cell].update([a, b])
    cells[a].add(cell)
    cells[b].add(cell)


def ends(c, *us):
    return tuple(sorted(nn for u in us for nn in term[u] if (c, nn) in m.caps))


def clean(u):
    return len(cells[u]) == 1 and len(v[u]) > 1 and v[u][0] != "hallway-entrance"


def points(u):
    return tuple(p[u])


fixed = {2742, 2744, 2748, 2745, 4026, 2374, 4023, 2743}


def crossing(c, pa, pb, k=()):
    if not m.strip(c, pa, pb, k):
        return False
    return True


def bridges():
    # Audit all distinct components across the same native public walking face.
    opts = defaultdict(list)
    for c, us in C.items():
        if len({comp[i] for i in us}) < 2:
            continue
        cand = sorted(i for i in us if clean(i) and i not in fixed)
        if not cand:
            continue
        for x, y in sorted(cKDTree([p[i] for i in cand]).query_pairs(135)):
            a, b = cand[x], cand[y]
            if comp[a] == comp[b] or math.dist(p[a], p[b]) < 0.03:
                continue
            if not crossing(c, points(a), points(b)):
                continue
            opts[tuple(sorted([comp[a], comp[b]]))].append(
                (math.dist(p[a], p[b]), a, b, c)
            )
    return opts


def candidates():
    # A door may be a valid terminal even if its original approach had
    # ordinary-room overlap. Require a new fully clear approach to the same face.
    targets = defaultdict(set)
    for t in bad:
        k = t[9]
        for n, edge in ent[k][0]:
            if [n, edge] not in ent[k][1] or not edge or edge not in eligible:
                continue
            if any(r != k for r in eligible[edge]["r"]):
                continue
            if not rooms[nd[n]["roomKey"]]["ok"]:
                continue
            targets[n].add((k, edge))
    bynode = defaultdict(set)
    for s in eligible:
        x = e[s]
        c = x.get("nativeCellId")
        if c not in C or x["kind"] != "walk":
            continue
        for n in [x["from"], x["to"]]:
            if n not in targets:
                continue
            if nd[n]["roomKey"] in m.faces[c][1]:
                bynode[n].add(c)
    result = {}
    for n, ts in targets.items():
        a = tuple(nd[n]["pointFeet"])
        opts = []
        for c in sorted(bynode[n]):
            for i in sorted(C[c]):
                if (
                    i in fixed
                    or not clean(i)
                    or math.dist(a, p[i]) > 85
                    or math.dist(a, p[i]) < 0.01
                ):
                    continue
                b = points(i)
                for path in [
                    (a, b),
                    (a, (a[0], b[1], a[2]), b),
                    (a, (b[0], a[1], a[2]), b),
                ]:
                    if len(path) > 2 and not m.corner(c, path[1]):
                        continue
                    if any(math.dist(q, u) < 0.01 for q, u in zip(path, path[1:])):
                        continue
                    cap = (n,) if (c, n) in m.caps else ()
                    if not all(
                        crossing(c, q, u, cap if j == 0 else ())
                        for j, (q, u) in enumerate(zip(path, path[1:]))
                    ):
                        continue
                    opts.append(
                        (comp[i], length(path) + (len(path) - 2) * 1.4, i, c, path, cap)
                    )
        if opts:
            result[n] = (sorted(ts), sorted(opts))
    return result


def corridors():
    # Use a chord only on the same public run, with forward motion, a
    # small lateral displacement and a shorter walk. No new portals.
    choices = {}
    for c, us in C.items():
        h = nx.Graph()
        for u in us:
            if u in fixed or not clean(u):
                continue
            for w, x in g[u].items():
                if w not in us or w in fixed or not clean(w) or w <= u:
                    continue
                j = x["j"]
                li = l[j]
                if (
                    li[2] != "walk"
                    or li[4] > 2
                    or li[3] not in e
                    or e[li[3]].get("nativeCellId") != c
                ):
                    continue
                h.add_edge(u, w, weight=x["weight"], j=j)
        for u in h:
            distance, paths = nx.single_source_dijkstra(h, u, cutoff=22)
            for w, ds in distance.items():
                if w <= u:
                    continue
                a, b = points(u), points(w)
                direct = math.dist(a, b) * 0.3048
                if direct < 0.5 or ds - direct < 0.012 or direct < ds * 0.74:
                    continue
                path = paths[w]
                line = [a]
                for x, y in zip(path, path[1:]):
                    li = l[h[x][y]["j"]]
                    line.extend(map(tuple, li[6][:: 1 if li[0] == x else -1][1:]))
                direction = m.unit(a, b)
                if max(m.deviation(a, b, q) for q in line) > 2.4:
                    continue
                if (
                    min(m.dot(m.vec(q, t), direction) for q, t in zip(line, line[1:]))
                    < -0.01
                ):
                    continue
                if not crossing(c, a, b):
                    continue
                choices[u, w] = ((ds - direct), u, w, c, path)
    # Prefer the longest savings without a tangle of overlapping diagonals.
    out = []
    used = set()
    for gain, u, w, c, path in sorted(choices.values(), reverse=True):
        travel = {tuple(sorted(q)) for q in zip(path, path[1:])}
        if used & travel:
            continue
        used.update(travel)
        out.append((gain, u, w, c, path))
    return out


if __name__ == "__main__":
    assert make() == read("test/batch1.json")
    tests = read("test/batch1.json.checked")
    assert (
        set(tests["results"]) == {"pass"}
        and digest(B / "test/batch1.json") == tests["inputHash"]
    )
    opts = bridges()
    print("bridging", [(k, len(z)) for k, z in opts.items()])
    ts = []
    checks = []
    for key, group in opts.items():
        for _, u, w, c in sorted(group)[:8]:
            checks.append(("span", [u, w, c], list(range(len(ts), len(ts) + 2))))
            ts.extend([[c, p[u], p[w], [], kind] for kind in ["gap", "path"]])
    cand = candidates()
    print("candidates", len(cand), Counter(bool(t[1][0][0]) for t in cand.values()))
    for n, (keys, group) in cand.items():
        for compid, cost, i, c, path, cap in group[:5]:
            ids = []
            for j, (a, b) in enumerate(zip(path, path[1:])):
                ids.append(len(ts))
                ts.append([c, a, b, cap if j == 0 else [], "path"])
            if len(path) > 2:
                x, y, z = path[1]
                ids.append(len(ts))
                ts.append([c, (x - 1, y, z), (x + 1, y, z), [], "corner"])
            checks.append(("approach", [n, keys, i, c, path], ids))
    corr = corridors()
    print("chord", len(corr))
    for _, a, b, c, path in corr:
        checks.append(("chord", [a, b, c, path], [len(ts)]))
        ts.append([c, p[a], p[b], [], "path"])
    status = proof(ts, "clearance")
    save("choices.json", checks)
    valid = [
        (kind, row)
        for kind, row, ids in checks
        if all(status[t] == "pass" for t in ids)
    ]
    print("used candidates", Counter(t[0] for t in valid))
    save("clear.json", valid)
