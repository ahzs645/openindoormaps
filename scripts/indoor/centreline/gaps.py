from proof import *
from collections import defaultdict
from scipy.spatial import cKDTree

g = nx.Graph()
g.add_edges_from((u, v) for u, v, *_ in links)
comp = {v: min(cc) for cc in nx.connected_components(g) for v in cc}
counts = Counter(comp[p[5]] for p in net["directory"] if p[5] >= 0)
core = counts.most_common()[0][0]
entrance = read(prior / "entrances.json")


def owner(i):
    v = verts[i]
    if len(v) == 2 and v[0] in nodes:
        return nodes[v[0]]["roomKey"]
    if v[0] == "guide-station" and v[1] in edges:
        e = edges[v[1]]
        if nodes[e["from"]]["roomKey"] == nodes[e["to"]]["roomKey"]:
            return nodes[e["from"]]["roomKey"]
    if i in terminals and terminals[i] in nodes:
        return nodes[terminals[i]]["roomKey"]


def anchors():
    ix = defaultdict(list)
    for v, p in enumerate(pos):
        if v not in comp:
            continue
        k = owner(v)
        if not k or not records[k]["ok"]:
            continue
        for c in seen.get(p, []):
            if (
                c
                and c in faces
                and k in faces[c][1]
                and any(
                    v in links[i][:2] and cell[i] == c and links[i][3] in eligible
                    for i in inc[p]
                )
            ):
                ix[c, k].append(v)
    return ix


def bridges():
    options = defaultdict(list)
    for (c, k), vs in anchors().items():
        if len({comp[i] for i in vs}) < 2:
            continue
        for u, v in itertools.combinations(vs, 2):
            if comp[u] == comp[v]:
                continue
            p, q = pos[u], pos[v]
            if not 0.015 < dist(p, q) < 95:
                continue
            if any(p == t for t in [q]) or not strip(c, p, q):
                continue
            options[pair(comp[u], comp[v])].append((dist(p, q), u, v, c, k))
    return options


def rooms_needing():
    out = []
    for p in net["directory"]:
        if p[5] >= 0:
            continue
        k = p[-1]
        for node, door in entrance[k][0]:
            if (
                [node, door] not in entrance[k][1]
                or not door
                or not edges[door]["enabled"]
                or edges[door]["kind"] != "door"
            ):
                continue
            r = nodes[node]
            for c in {
                e.get("nativeCellId")
                for e in edges.values()
                if e["id"] in eligible and node in (e["from"], e["to"])
            }:
                out.append([p[0], k, c, node, r["roomKey"], door, r["pointFeet"]])
    return out


if __name__ == "__main__":
    ops = bridges()
    print("gap options", len(ops), sum(map(len, ops.values())))
    print(
        "largest",
        sorted(
            [
                (counts[i], counts[j], len(opts), min(opts)[:4])
                for (i, j), opts in ops.items()
                if counts[i] + counts[j] > 0
            ],
            reverse=True,
        )[:12],
    )
    opts = [o for _, rows in sorted(ops.items()) for o in sorted(rows)[:4]]
    out("bridge-options.json", opts)
    rm = rooms_needing()
    print(
        "rooms with source",
        len(rm),
        len(set(r[1] for r in rm)),
        Counter(r[0][:2] for r in rm),
    )
    out("missing.json", rm)
    tasks = [trial(c, pos[u], pos[v], (), "gap") for l, u, v, c, k in opts]
    if tasks:
        res = proof(tasks)
        passed = [o for o, t in zip(opts, res) if t == "pass"]
        out("bridge-clear.json", passed)
        print("cleared", len(passed))
