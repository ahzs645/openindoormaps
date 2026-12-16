"""Build a conservative hallway layer and a separate public-model fallback.
Physical anchors and source permissions are immutable. Source branches are
only joined by explicit graph identity, never by a visual intersection."""

from data import *
from bench import make, flat
from copy import deepcopy
import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra

L = deepcopy(l)
P = deepcopy(p)
V = net["vertices"].copy()
D = deepcopy(d)
for row in D:
    row[4] = row[5]
    row[6] = row[7]
bykey = {q[9]: q for q in D}


def vertex(tag, p):
    key = json.dumps(tag, separators=(",", ":"))
    assert key not in V
    V.append(key)
    P.append(p)
    return len(P) - 1


def link(u, v, k, ev, o, path):
    assert P[u] == path[0] and P[v] == path[-1] and u != v
    L.append([u, v, k, ev, o, length(path), path])
    return len(L) - 1


def validate(tag):
    chk = read(tag + ".json.checked")
    assert (
        chk["inputHash"] == digest(B / (tag + ".json"))
        and chk["sourceHash"] == net["source"]
    )
    return chk["results"]


assert make() == read("test/batch1.json") and set(validate("test/batch1")) == {"pass"}
# Extend the existing horizontal lift lobby line through its actual door.
# The four shifting guides are interior draw points, not thresholds.
assert l[5526][3] == "door:400176:1688263" and l[8344][:2] == [2748, 2374]
moved = {tuple(pt): flat(pt) for pt in [p[2742], p[2744], p[4026], l[7626][6][1]]}
changes = []
for i, u in enumerate(P):
    if tuple(u) in moved:
        assert i in [2742, 2744, 4026] and len(v[i]) > 1
        P[i] = moved[tuple(u)]
for j, x in enumerate(L):
    if not any(tuple(q) in moved for q in x[-1]):
        continue
    assert j in [5521, 5522, 5523, 7707, 7627, 7626] and x[2] == "walk"
    new = [moved.get(tuple(pt), pt) for pt in x[-1]]
    x[5:] = length(new), new
    changes.append(j)
through = link(2744, 2748, "door", l[5526][3], 8, [P[2744], P[2748]])
suppressed = [5526, 5523]
proof = validate("clearance")
choices = read("choices.json")
approved = [
    (name, q) for name, q, ids in choices if all(proof[t] == "pass" for t in ids)
]
use = []
for name, q in approved:
    if name == "span":
        a, b, c = q
        if comp[a] == comp[b]:
            continue
        assert all(rooms[nd[v[j][0]]["roomKey"]]["ok"] for j in (a, b))
        use.append(link(a, b, "walk", c, 9, [P[a], P[b]]))
        comp = groups(graph(L))
# A short chord replaces only the redundant bend for through traffic. All
# incident door branches and the full original walk remain individually usable.
for name, q in approved:
    if name != "chord":
        continue
    a, b, c, path = q
    assert path[0] == a and path[-1] == b and P[a] == p[a] and P[b] == p[b]
    assert sum(g[i][j]["weight"] for i, j in zip(path, path[1:])) > length([P[a], P[b]])
    use.append(link(a, b, "walk", c, 10, [P[a], P[b]]))
if (B / "detours.json").exists():
    receipts = validate("detour-tests")
    for a, b, c, path, ids in read("detours.json"):
        if comp[a] == comp[b] or not all(receipts[i] == "pass" for i in ids):
            continue
        assert P[a] == path[0] and P[b] == path[-1]
        print("new public bend", a, b, c, len(path), round(length(path), 2))
        use.append(link(a, b, "walk", c, 9, path))
        comp = groups(graph(L))
candidates = defaultdict(list)
for name, q in approved:
    if name != "approach":
        continue
    n, keys, i, c, path = q
    assert path[0] == nd[n]["pointFeet"] and path[-1] == P[i]
    for k, door in keys:
        assert all([n, door] in side for side in ent[k]) and door in eligible
        assert (
            set(eligible[door]["r"]) <= {k}
            and rec[k]["walkable"]
            and rec[k]["access"] != "staff"
        )
        candidates[k].append(
            (comp[i] != 0, length(path) + 1.4 * (len(path) - 2), n, door, i, c, path)
        )
anchors = coord.copy()
reports = {}
# Reuse an entry point only if it is actually the same source node.
for t in D:
    k = t[9]
    if t[5] >= 0:
        continue
    options = []
    for n, door in ent[k][0]:
        if (
            [n, door] not in ent[k][1]
            or n not in anchors
            or door
            and door not in eligible
        ):
            continue
        a = anchors[n]
        if door and set(eligible[door]["r"]) - {k}:
            continue
        options.append((comp[a] != 0, a, n, door))
    if options and (not min(options)[0] or not candidates[k] or min(candidates[k])[0]):
        _, a, n, door = min(options)
        t[5] = a
        t[8] = "Verified existing entrance" if door else "Existing connector"
        reports[k] = [t[8], n, door, []]
        continue
    if candidates[k]:
        _, _, n, door, b, c, path = min(candidates[k])
        if n in anchors:
            a = anchors[n]
            if comp[a] != comp[b]:
                continue
        else:
            a = vertex(["new-approach", k, n], path[0])
            use.append(link(a, b, "walk", door, 11, path))
            comp[a] = comp[b]
            anchors[n] = a
        t[5] = a
        t[8] = "Checked hallway approach"
        reports[k] = [t[8], n, door, []]
# Only use unblocked original native edges in both directions. Existing
# refused geometry stays out of the new hallway layer.
held = set()
with open(r / "input/held.csv", encoding="utf-8-sig") as fp:
    for row in csv.DictReader(fp):
        held.add(row["Source edge"])
native = nx.Graph()
for s, q in eligible.items():
    x = e[s]
    a, b = x["from"], x["to"]
    assert (
        x["enabled"]
        and x["pointsFeet"][0] == nd[a]["pointFeet"]
        and x["pointsFeet"][-1] == nd[b]["pointFeet"]
    )
    assert all(
        rec[k]["walkable"] and rec[k]["access"] != "staff" for k in x["roomKeys"]
    )
    if s in held:
        continue
    if x["kind"] not in ("walk", "opening", "door"):
        continue
    if nd[a]["pointFeet"][2] != nd[b]["pointFeet"][2]:
        continue
    if not all(w in eligible for w in q["p"]):
        continue
    cost = length(x["pointsFeet"]) + 0.000001
    native.add_edge(
        a,
        b,
        id=s,
        required=q["r"],
        w=cost,
        avoid=cost * (4 if q["r"] else 1) + 60 * len(q["r"]) + 10 * (s in held),
    )


# Never let a room become a bridge for unrelated trips.
# Dedicated endpoint arms terminate at the door approach or at the record's own arrival.
def addresses(k):
    keys = []
    for n, door in ent[k][0]:
        if [n, door] not in ent[k][1]:
            continue
        if door and door not in eligible:
            continue
        keys.append((n, door))
    arr = rec[k].get("arrival")
    if arr and nd[arr]["roomKey"] == k and arr not in [j[0] for j in keys]:
        keys.append((arr, "inside"))
    return keys


def search(roots, ordinary=False):
    roots = sorted(set(roots) & set(native))
    if not roots:
        return {}, {}
    return nx.multi_source_dijkstra(
        native,
        roots,
        weight=(
            "avoid"
            if ordinary
            else (lambda a, b, t: None if t["required"] or t["id"] in held else t["w"])
        ),
    )


prefix = {}


def arm(path, start, tag, origin, stop=None):
    u = start
    ids = []
    for j, (a, b) in enumerate(zip(path, path[1:])):
        s = native[a][b]["id"]
        x = e[s]
        pts = x["pointsFeet"][:: 1 if x["from"] == a else -1]
        # Exact shared prefixes are reusable within the same optional branch tree.
        if (
            origin >= 14
            and (u, b) in prefix
            and not (stop is not None and j == len(path) - 2)
        ):
            u, idx = prefix[u, b]
            ids.append(idx)
            continue
        w = (
            stop
            if stop is not None and j == len(path) - 2
            else vertex(["model-point", origin, tag, j, b], nd[b]["pointFeet"])
        )
        ids.append(link(u, w, x["kind"], s, origin, pts))
        if origin >= 14:
            prefix[u, b] = (w, ids[-1])
        u = w
    assert stop is None or stop == u
    return u, ids


def owned(k, roots, goals):
    # Bidirectional Dijkstra with a destination-specific room policy.
    choices = []
    for n, typ in goals:
        if n not in native:
            continue
        dist, paths = nx.single_source_dijkstra(
            native,
            n,
            weight=lambda a, b, t: (
                t["w"] if not set(t["required"]) - {k} and t["id"] not in held else None
            ),
        )
        for t in roots.keys() & dist.keys():
            if t == n and roots[t] is None:
                continue
            choices.append((typ == "inside", dist[t], n, typ, paths[t][::-1]))
    return min(choices) if choices else None


def classify(D, L):
    cc = groups(graph(L))
    counts = Counter(cc[row[5]] for row in D if row[5] >= 0)
    assert cc[next(row[5] for row in D if row[0] == "03-014")] == 0
    for t in D:
        t[7] = (
            "No stop"
            if t[5] < 0
            else (
                "Campus"
                if cc[t[5]] == 0
                else "Local" if counts[cc[t[5]]] > 1 else "Isolated"
            )
        )
    return cc


comp = classify(D, L)


def join_groups(ordinary):
    global comp
    dist, paths = search([n for n, u in anchors.items() if comp[u] == 0], ordinary)
    grouped = defaultdict(list)
    for n, u in anchors.items():
        if comp[u] and n in dist:
            grouped[comp[u]].append((dist[n], n))
    for gp, opts in grouped.items():
        _, n = min(opts)
        path = paths[n]
        used = [native[x][y]["id"] for x, y in zip(path, path[1:])]
        assert all(not eligible[s]["r"] for s in used) or ordinary
        u, ids = arm(
            path,
            anchors[path[0]],
            "group-" + str(gp),
            14 if ordinary else 12,
            anchors[n],
        )
        for t in D:
            if t[5] >= 0 and comp[t[5]] == gp:
                reports[t[9]] = [
                    "Model connection" if ordinary else "Public source connection",
                    n,
                    None,
                    ids,
                ]
    comp = classify(D, L)


join_groups(False)
# This source-backed landing is itself the transfer. The room table has
# no arrivalNodeId, but the exact occupied surface has a unique owned node.
landing = "landing:local:07:311:08:1487816:1620957:1"
landing_node = "local:local:07:311:08:1487816:1620957:1"
assert (
    rec[landing]["through"]
    and rec[landing]["walkable"]
    and rec[landing]["access"] != "staff"
)
assert (
    nd[landing_node]["roomKey"] == landing
    and nd[landing_node]["levelId"] == rec[landing]["level"]
)
u = coord[landing_node]
assert comp[u] == 0 and P[u] == nd[landing_node]["pointFeet"] and bykey[landing][5] < 0
assert all(
    l[j][3] in eligible and u in l[j][:2] and not eligible[l[j][3]]["r"]
    for j in [7102, 7103, 7122]
)
bykey[landing][5] = u
bykey[landing][8] = "Existing landing"
reports[landing] = ["Existing landing", landing_node, None, [7102, 7103, 7122]]
# Attribute every new component to the actual gap links on its campus path.
route_graph = graph(L)
base = next(q[5] for q in D if q[0] == "03-014")
for q in D:
    k = q[9]
    if q[7] == "Campus" and q[6] != "Campus" and k not in reports:
        path = nx.shortest_path(route_graph, base, q[5], weight="weight")
        ids = [
            route_graph[a][b]["j"]
            for a, b in zip(path, path[1:])
            if L[route_graph[a][b]["j"]][4] == 9
        ]
        assert ids
        reports[k] = ["Checked corridor link", None, None, ids]
    if q[5] >= 0 or rec[k]["access"] == "staff" or not rec[k]["walkable"]:
        continue
    roots = {n: u for n, u in anchors.items() if comp[u] == 0}
    option = owned(k, roots, addresses(k))
    if not option:
        continue
    inside, cost, n, typ, path = option
    a, ids = arm(path, roots[path[0]], k, 13)
    q[5] = a
    q[8] = (
        ("Landing only" if rec[k]["stair"] else "Model arrival")
        if inside
        else "Model doorway"
    )
    reports[k] = [q[8], n, typ, ids]
comp = classify(D, L)
print(
    "hallways",
    len(L),
    Counter(t[7] for t in D),
    Counter(v[0] for v in reports.values()),
)
basesize = len(L)
strictD = deepcopy(D)
direct = deepcopy(reports)
strictCount = len(P)
# Use the public-model fallback on a separate layer. Each satellite can
# receive only one anchor into the main network. No native path may ever
# be substituted for a working hallway-to-hallway journey.
join_groups(True)
# Retain the first verified root for the entire fallback tree. Share
# prefixes across adjacent destinations without linking different roots.
dist, paths = search([n for n, u in anchors.items() if comp[u] == 0], True)
for t in D:
    k = t[9]
    if t[5] >= 0 or rec[k]["access"] == "staff" or not rec[k]["walkable"]:
        continue
    opts = [
        (typ == "inside", dist[n], n, typ, paths[n])
        for n, typ in addresses(k)
        if n in dist
    ]
    if not opts:
        continue
    inside, cost, n, typ, path = min(opts)
    u, ids = arm(path, anchors[path[0]], k, 15)
    t[5] = u
    t[8] = (
        ("Landing only" if rec[k]["stair"] else "Model arrival")
        if inside
        else "Model doorway"
    )
    reports[k] = [t[8], n, typ, ids]
comp = classify(D, L)
# The stair record lacks a valid flight. An actual measured portal is
# reached on the display-area side only. Never cross it or enable the stair.
key = "rm-400176-4ebbf37094e0"
portal = "door:400176:1680713"
assert (
    bykey[key][0] == "03-S204" and bykey[key][5] < 0 and rec[key]["access"] != "staff"
)
assert (
    portal in eligible
    and doors[portal][4] == "connected"
    and doors[portal][5]
    and e[portal]["enabled"]
)
end, inside = e[portal]["from"], e[portal]["to"]
owner = nd[end]["roomKey"]
assert nd[inside]["roomKey"] == key and rooms[owner]["t"] == "03-2041"
assert nd[end]["levelId"] == rec[key]["level"] and set(eligible[portal]["r"]) == {owner}
path = paths[end]
u, ids = arm(path, anchors[path[0]], key, 15)
assert all(L[j][3] != portal and key not in e[L[j][3]]["roomKeys"] for j in ids)
assert owner in {k for j in ids for k in eligible[L[j][3]]["r"]}
bykey[key][5] = u
bykey[key][8] = "Outside door only. Stair disabled."
reports[key] = [bykey[key][8], end, portal, ids]
# Local pairs in otherwise detached source components still have value.
for component in sorted(nx.connected_components(native), key=len, reverse=True):
    if component & dist.keys():
        continue
    rows = [
        t
        for t in D
        if t[5] < 0
        and rec[t[9]].get("arrival") in component
        and rec[t[9]]["access"] != "staff"
    ]
    start = [(n, i) for n, i in anchors.items() if n in component]
    if not rows or (not start and len(rows) < 2):
        continue
    if start:
        n, u = sorted(start)[0]
    else:
        n = rec[rows[0][9]]["arrival"]
        u = vertex(["local-origin", n], nd[n]["pointFeet"])
    for t in rows:
        k = t[9]
        end = rec[k]["arrival"]
        path = nx.shortest_path(native, n, end, weight="avoid")
        target, ids = arm(path, u, k, 16)
        t[5] = target
        t[8] = "Local model arrival"
        reports[k] = [t[8], end, "inside", ids]
comp = classify(D, L)
print(
    "model", len(L), Counter(t[7] for t in D), Counter(v[0] for v in reports.values())
)
print(
    "missing",
    [
        (t[0], t[7])
        for t in D
        if t[7] != "Campus" and any(x in paths for x, _ in addresses(t[9]))
    ][:24],
)
print(
    "unmatched",
    Counter(
        (t[7], rec[t[9]]["access"], bool(rec[t[9]].get("arrival")), rec[t[9]]["stair"])
        for t in D
        if t[7] != "Campus"
    ),
)
