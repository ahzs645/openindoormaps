"""Compile the planar edits and verify graph invariants from the previous release."""

from splice import *
import csv
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra
from copy import deepcopy

root = Path(__file__).resolve().parent
release = base / "release"
release.mkdir(exist_ok=True)


def save(file, thing):
    (release / file).write_text(compact(thing))


def table(name, cols, rows):
    with (release / (name + ".csv")).open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(cols)
        w.writerows(rows)


def length(ps):
    return sum(math.dist(p, q) for p, q in zip(ps, ps[1:])) * 0.3048


def check_receipt(name):
    file = base / (name + ".json")
    proof = read(str(file) + ".checked")
    assert proof["inputHash"] == sha(file) and proof["sourceHash"] == net["source"]
    assert len(proof["results"]) == len(read(file)) and set(proof["results"]) == {
        "pass"
    }


check_receipt("fit-tests")
check_receipt("splice-tests")
check_receipt("junction-tests")
assert not set(M).intersection(fixed)
assert len(M) == len(plan["moves"]) and all(a[2] == b[2] for a, b in M.items())
validator = Fit(set())
validator.at = M
validator.equal = plan["equal"]
assert compact(validator.tasks()) == compact(load("fit-tests"))
assert all(loc(p) == p for i, p in enumerate(pos) if i in terminals)
P = [loc(p) for p in pos]
V = net["vertices"].copy()
L = deepcopy(links)
for i in changed:
    ps = updated(i)
    assert links[i][2] == "walk" and cell[i] and all(x[2] == ps[0][2] for x in ps)
    L[i][5:] = [length(ps), ps]


def add(u, v, e, o, ps):
    assert P[u] == ps[0] and P[v] == ps[-1] and u != v
    L.append([u, v, "walk", e, o, length(ps), ps])
    return len(L) - 1


def vertex(key, p):
    tag = compact(key)
    assert tag not in V
    V.append(tag)
    P.append(tuple(p))
    return len(P) - 1


new = []
for u, v, c, t in plan["equal"]:
    assert P[u] == P[v] and verts[u][0] == verts[v][0] == t and comp[u] == comp[v]
    j = add(u, v, t, 4, [P[u], P[v]])
    new.append(
        [j, "Shared doorway", nodeb := nodes[t]["building"], fl[P[u][2]], t, 0, u, v]
    )
splits = {}
for row in load("splices"):
    u, v, c, k, kind, ps = [row[s] for s in ("u", "v", "cell", "room", "kind", "path")]
    ps = list(map(tuple, ps))
    assert records[k]["ok"] and k in faces[c][1]
    assert (row["u"], row["v"], c, k, kind) in [tuple(r[:5]) for r in entries]
    if kind == "seam":
        witness = next(r for r in seams if r["u"] == u and r["v"] == v)
        assert ps[:2] == list(map(tuple, witness["pts"][:2])) and witness["joinedSlab"]
    for side in ["left", "right"]:
        if row[side] is None:
            continue
        _, i, p, _ = row[side]
        p = tuple(p)
        assert i not in splits and L[i][2] == "walk" and cell[i] == c
        a, b, _, edge, origin, metres, line = L[i]
        line = list(map(tuple, line))
        ix = min(
            range(len(line) - 1),
            key=lambda j: sh.distance(
                LineString([xy(line[j]), xy(line[j + 1])]), Point(xy(p))
            ),
        )
        junction = vertex(["junction", c, i], p)
        L[i][1] = junction
        a1 = line[: ix + 1] + [p]
        b1 = [p] + line[ix + 1 :]
        L[i][5:] = [length(a1), a1]
        j = add(junction, b, edge, origin, b1)
        splits[i] = j
        assert abs(L[i][5] + L[j][5] - metres) < 1e-8
        if side == "left":
            u = junction
        else:
            v = junction
    j = add(
        u,
        v,
        ("slab-join:" if kind == "seam" else "same-hall:") + k,
        6 if kind == "seam" else 5,
        ps,
    )
    new.append(
        [
            j,
            "Slab seam" if kind == "seam" else "Same hallway",
            records[k]["b"],
            fl[P[u][2]],
            records[k]["t"],
            round(length(ps), 3),
            u,
            v,
        ]
    )
directory = deepcopy(net["directory"])
for p in directory:
    p[4] = p[5]
    p[6] = p[7]
for key, v, c, node, path in plan["leaves"]:
    ps = list(map(tuple, path))
    p = next(q for q in directory if q[9] == key)
    assert p[5] < 0 and tuple(nodes[node]["pointFeet"]) == ps[0]
    ref = node.rsplit(":", 1)[0]
    assert all([node, ref] in side for side in read(prior / "entrances.json")[key])
    u = vertex(["hallway-entrance", key, ref], ps[0])
    j = add(u, v, ref, 7, ps)
    new.append([j, "Door approach", p[2], p[3], p[0], round(length(ps), 3), u, v])
    p[5] = u
    p[8] = "New door approach"
# Reuse the shorter link to split a longer walk at its proven shared guide.
# This preserves the full shape while removing a forced out-and-back in the graph.
shared = {}
detail = []
tests = load("junction-tests")
for row in load("junctions"):
    i, j, u, x, y, c, h = [
        row[t] for t in ("index", "via", "vertex", "common", "other", "cell", "room")
    ]
    assert (
        cell[i] == cell[j] == c
        and i not in splits
        and j not in splits
        and i not in shared
    )
    assert (
        all(owner(t) == h and t not in terminals for t in (u, x, y))
        and records[h]["ok"]
    )
    assert L[j][2] == L[i][2] == "walk" and L[j][4] <= 1 and L[i][4] <= 1
    assert set(L[j][:2]) == {u, x} and set(L[i][:2]) == {x, y}
    direction = 1 if L[i][0] == x else -1
    line = [tuple(q) for q in L[i][6][::direction]]
    stub = [tuple(q) for q in L[j][6][:: 1 if L[j][0] == x else -1]]
    assert line[:2] == stub and len(stub) == 2 and line[1] == P[u]
    assert geometries[i][::direction][1] == pos[u] and geometries[j][
        :: 1 if links[j][0] == x else -1
    ] == [pos[x], pos[u]]
    a, p, b = line[:3]
    assert compact([tests[k] for k in row["tests"]]) == compact(
        [sq(c, p), trial(c, a, p), trial(c, p, b)]
    )
    remaining = line[1:][::direction]
    L[i][0 if direction == 1 else 1] = u
    assert abs(L[i][5] - L[j][5] - length(remaining)) < 1e-7
    L[i][5:] = [length(remaining), remaining]
    shared[i] = j
    detail.append(
        [i, j, u, x, y, records[h]["b"], fl[p[2]], records[h]["t"], round(L[j][5], 4)]
    )
table(
    "junctions",
    [
        "Split walk",
        "Reused walk",
        "Station",
        "Common end",
        "Other end",
        "Building",
        "Floor",
        "Public hall",
        "Shared metres",
    ],
    detail,
)
assert not set(shared).intersection(shared.values())
# Check every pre-existing link as a continuous, reversible edge or two-edge chain.
for j, old in enumerate(links):
    a, b, k = old[:3]
    assert old[2:5] == L[j][2:5]
    if j in shared:
        r = shared[j]
        assert len(set(L[j][:2]) & set(L[r][:2])) == 1 and (
            set(L[j][:2]) ^ set(L[r][:2])
        ) == {a, b}
    elif j in splits:
        assert L[j][0] == a and L[j][1] == L[splits[j]][0] and L[splits[j]][1] == b
    else:
        assert L[j][:2] == [a, b]
    if k != "walk":
        assert old == L[j]
assert len(set(V)) == len(V)
for u, v, k, m, o, l, ps in L:
    assert P[u] == tuple(ps[0]) and P[v] == tuple(ps[-1]) and abs(length(ps) - l) < 1e-7
    assert all(math.isfinite(t) for q in ps for t in q)
    if o in (5, 6, 7):
        assert l > 0 and len(set(x[2] for x in ps)) == 1


def calc(lines, ix):
    graph = nx.Graph()
    best = {}
    for a, b, _, _, _, d, _ in lines:
        graph.add_edge(a, b)
        for i, j in ((a, b), (b, a)):
            best[i, j] = min(best.get((i, j), math.inf), d)
    groups = {i: min(cc) for cc in nx.connected_components(graph) for i in cc}
    verts = np.array([p[ix] for p in directory])
    valid = verts >= 0
    m = csr_matrix((list(best.values()), list(zip(*best))))
    dist = np.full((len(verts), len(verts)), np.inf)
    dist[np.ix_(valid, valid)] = dijkstra(m, indices=verts[valid])[:, verts[valid]]
    labels = np.array([groups.get(v, -1) for v in verts])
    assert np.array_equal(
        np.isfinite(dist), (labels[:, None] == labels[None, :]) & valid[:, None]
    )
    np.fill_diagonal(dist, np.inf)
    return dist, groups, labels


old, oldGroup, oldLabels = calc(links, 4)
after, newGroup, newLabels = calc(L, 5)
before = np.isfinite(old)
now = np.isfinite(after)
with np.load(prior / "pairs.npz") as previous:
    assert np.array_equal(before, previous["candidate"])
    assert [p[9] for p in directory] == list(previous["directory"])
assert not (before & ~now).any()
assert all(
    len(set(newGroup[i] for i in oldGroup if oldGroup[i] == g)) == 1
    for g in set(oldGroup.values())
)
doorsLog = []
for i, t in sorted(terminals.items()):
    if not t.startswith("door:"):
        continue
    assert pos[i] == P[i] and i in newGroup
    old_count = sum(oldLabels == oldGroup[i])
    new_count = sum(newLabels == newGroup[i])
    assert new_count >= old_count
    building = (
        nodes[t]["building"]
        if t in nodes
        else next(classify(j) for j in sorted(inc[pos[i]]) if classify(j) != "?")
    )
    doorsLog.append(
        [
            building,
            fl[pos[i][2]],
            t,
            i,
            int(old_count),
            int(new_count),
            "Fixed",
            "Preserved",
        ]
    )
indexMap = {
    k: i
    for i, k in enumerate(
        sorted(set(newLabels) - {-1}, key=lambda k: (-sum(newLabels == k), k))
    )
}
newCampus = newLabels == newGroup[next(p[5] for p in directory if p[7] == "Campus")]
other = np.array([p[2] for p in directory])
assert np.array_equal(newCampus, (now & (other[:, None] != other[None, :])).any(axis=1))
for i, p in enumerate(directory):
    p[7] = (
        "Campus"
        if newCampus[i]
        else "No stop" if p[5] < 0 else "Local" if now[i].any() else "Isolated"
    )
    assert p[6] != "Campus" or p[7] == "Campus"
added = now & ~before
common = before & now
delta = after[common] - old[common]


def digest(x):
    return hashlib.sha256(x.tobytes()).hexdigest()


fields = [
    "Building",
    "Floor",
    "Directory entries",
    "Prior campus",
    "Now campus",
    "New campus",
    "Hallway stops",
    "Adjusted walks",
    "Door points",
    "Prior bends",
    "Now bends",
    "New directions",
]
areas = Counter()


def address(i):
    return (classify(i), fl[geometries[i][0][2]])


for i in changed:
    areas[address(i)] += 1


def bends(ps):
    return sum(
        dot(unit(a, b), unit(b, c)) < math.cos(math.radians(5))
        for a, b, c in zip(ps, ps[1:], ps[2:])
        if min(dist(a, b), dist(b, c)) > 1e-5
    )


orig = Counter()
final = Counter()
for ps in allchains:
    ref = Counter(classify(i) for p in ps for i in sorted(inc[p])).most_common()[0][0]
    key = (ref, fl[ps[0][2]])
    orig[key] += bends(ps)
    final[key] += bends([loc(p) for p in ps])
floorRows = []
keys = sorted(
    set((r[2], r[3]) for r in directory)
    | set(areas)
    | set(orig)
    | {tuple(r[:2]) for r in doorsLog},
    key=lambda k: (k[0], float(k[1])),
)
for b, f in keys:
    mask = [i for i, q in enumerate(directory) if q[2] == b and q[3] == f]
    floorRows.append(
        [
            b,
            f,
            len(mask),
            sum(directory[i][6] == "Campus" for i in mask),
            sum(directory[i][7] == "Campus" for i in mask),
            sum(
                directory[i][6] != "Campus" and directory[i][7] == "Campus"
                for i in mask
            ),
            sum(directory[i][5] >= 0 for i in mask),
            areas[b, f],
            sum(row[0] == b and row[1] == f for row in doorsLog),
            orig[b, f],
            final[b, f],
            int(added[mask].sum()),
        ]
    )
table("floors", fields, floorRows)
table(
    "doors",
    [
        "Building",
        "Floor",
        "Source door side",
        "Vertex",
        "Previous reachable entries",
        "Current reachable entries",
        "Position",
        "Connectivity",
    ],
    doorsLog,
)
table(
    "new-links",
    ["Link", "Type", "Building", "Floor", "Source", "Length m", "From", "To"],
    new,
)
table(
    "directory",
    [
        "Label",
        "Name",
        "Building",
        "Floor",
        "Previous",
        "Current",
        "Endpoint",
        "Prior peers",
        "Current peers",
        "Record ID",
    ],
    [
        [
            p[0],
            p[1],
            p[2],
            p[3],
            p[6],
            p[7],
            p[8],
            int(before[i].sum()),
            int(now[i].sum()),
            p[9],
        ]
        for i, p in enumerate(directory)
    ],
)
table(
    "geometry",
    ["Link", "Building", "Floor", "Cell", "Prior metres", "Current metres", "Source"],
    [
        [
            i,
            *address(i),
            cell[i],
            round(links[i][5], 4),
            round(
                L[i][5]
                + (
                    L[splits[i]][5]
                    if i in splits
                    else L[shared[i]][5] if i in shared else 0
                ),
                4,
            ),
            links[i][3],
        ]
        for i in sorted(changed)
    ],
)
stats = dict(
    reusedWalks=len(shared),
    sharedJunctions=len({t[2] for t in detail}),
    before=int(sum(p[6] == "Campus" for p in directory)),
    after=int(newCampus.sum()),
    directory=len(directory),
    newTotalStops=sum(p[5] >= 0 for p in directory),
    classification=dict(Counter(p[7] for p in directory)),
    originalDirections=int(before.sum()),
    candidateDirections=int(now.sum()),
    newDirections=int(added.sum()),
    newInterbuilding=int((added & (other[:, None] != other[None, :])).sum()),
    lost=int((before & ~now).sum()),
    checkedPairs=int(len(directory) * (len(directory) - 1)),
    originalLinks=len(links),
    links=len(L),
    adjustedLinks=len(changed),
    movedPlanPoints=len(M),
    runs=len(allchains),
    bendsBefore=sum(orig.values()),
    bendsAfter=sum(final.values()),
    fixedDoorSides=len(doorsLog),
    fixedDoorCrossings=sum(l[2] == "door" for l in links),
    sameDoorStations=len(plan["equal"]),
    newBranches=len(plan["leaves"]),
    newConnections=len(load("splices")),
    seamRepairs=len(seams),
    priorComponents=len(set(oldLabels) - {-1}),
    components=len(indexMap),
    baselineHash=digest(before),
    candidateHash=digest(now),
    shorterByOver10cm=int((delta < -0.10).sum()),
    longerByOver10cm=int((delta > 0.10).sum()),
    medianChangeMetres=float(np.median(delta)),
    largestIncreaseMetres=float(delta.max()),
    largestDecreaseMetres=float(-delta.min()),
)
print(json.dumps(stats, indent=2))
save("summary.json", stats)
save(
    "network.json",
    dict(
        source=net["source"],
        arcs=net["arcs"],
        vertices=V,
        positions=P,
        linkFields=net["linkFields"],
        links=L,
        directory=directory,
        summary=stats,
        splitLinks=splits,
        reusedLinks=shared,
        adjusted=sorted(changed),
    ),
)
np.savez_compressed(
    release / "pairs.npz",
    directory=np.array([p[9] for p in directory]),
    baseline=before,
    candidate=now,
)
oldData = read(prior / "display.json")


def display(p):
    return [round(p[0], 6), round(-p[1], 6)]


def legend(k, e):
    return e.replace("Lift Tea Lab", "Teaching Lab lift")


disk = []
for i, (u, v, k, e, o, m, ps) in enumerate(L):
    label = legend(k, oldData["links"][i][6]) if i < len(links) else ""
    disk.append(
        [u, v, k, int(o >= 5), round(m, 9), [display(q) for q in ps[1:-1]], label]
    )
payload = dict(
    stats=stats,
    rooms=oldData["rooms"],
    places=directory,
    coords=[[*display(p), fl[p[2]]] for p in P],
    links=disk,
    previous=dict(coords=oldData["coords"], links=oldData["links"]),
    doors=sorted(
        [r[3] for r in doorsLog] + [r[-2] for r in new if r[1] == "Door approach"]
    ),
)
save("display.json", payload)
save(
    "checkpoints.json",
    {
        k: [
            None if not np.isfinite(after[i, j]) else float(after[i, j])
            for j in range(len(directory))
        ]
        for i, p in enumerate(directory)
        for k in [p[9]]
        if p[0] in ("03-014", "10-1504", "08-305", "10-1001")
    },
)
