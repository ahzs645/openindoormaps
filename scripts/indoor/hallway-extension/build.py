"""Build a self-contained UNBC routing candidate from trusted Drive handoffs and local proof outputs."""

import collections, csv, hashlib, io, json, math, sys, zipfile
from pathlib import Path
import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components, dijkstra

source, checks, leaf, out = map(Path, sys.argv[1:5])
out.mkdir(exist_ok=True, parents=True)
root = Path(__file__).parent


def load(file):
    return json.loads(file.read_bytes())


def digest(b):
    return hashlib.sha256(b).hexdigest()


def unpack(name, path, hash):
    with zipfile.ZipFile(source / name) as z:
        b = z.read(path)
    assert digest(b) == hash
    return b


def compact(v):
    return json.dumps(v, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def dump(name, v):
    (out / name).write_text(compact(v))


def table(name, fields, rows):
    with (out / name).open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(fields)
        w.writerows(rows)


def index(rows, key):
    return {r[key]: r for r in rows}


report = load(checks / "checked.json")
branches = load(leaf / "branches.json")
assert (
    report["sourceHash"]
    == branches["sourceHash"]
    == "28140a977977564e410af86585928533c43c2ea584f6a2530b2e4c3cb531b748"
)
assert (
    report["arcHash"]
    == branches["arcHash"]
    == "a34aeaea9c441d1967214665d1c3f58f7296a0e88cf45536836246e0c4bd6e18"
)
assert (
    report["cache"]
    == "3afe11db8c36e74b147724290545c77bca4efe0d35718445271f00316611f36a"
)
arcs = json.loads(
    unpack("UNBC-upper-landing-viewer.zip", "verification/arcs.json", report["arcHash"])
)
atlas = source / "UNBC-campus-walking-atlas.zip"
assert (
    digest(atlas.read_bytes())
    == "49a88bde4e9f86a409aa4672b84b6dc0d96aa40539bddf76d87164ac8a922d8f"
)
with zipfile.ZipFile(atlas) as z:
    g = zipfile.ZipFile(io.BytesIO(z.read("atlas-generator.zip")))
    raw = g.read(next(n for n in g.namelist() if n.endswith("/audit/stops.json")))
    assert (
        digest(raw)
        == "0c8e20a21737b8b0115cf5732c2cc36664dd70373f04ecdd811c9819660d212b"
    )
    stops = index(json.loads(raw), "key")
    rows = list(csv.DictReader(io.StringIO(z.read("directory-records.csv").decode())))
    ref = list(csv.reader(io.StringIO(z.read("all-pair-reachability.csv").decode())))
ks = [q["record"] for q in rows]
assert len(ks) == len(set(ks)) == 1606
assert all(stops[k]["departVertex"] == stops[k]["arriveVertex"] for k in ks)
assert len(ref) == 1607 and ref[0][1:] == ks and [q[0] for q in ref[1:]] == ks
prior = np.array([[x == "1" for x in q[1:]] for q in ref[1:]], bool)
del ref
data = json.loads(
    unpack("UNBC.rotunda.reviter.zip", "viewer/indoor.json", report["sourceHash"])
)
records = index(data["records"], "key")
levels = data["nativeLevels"]
edges = index(data["edges"], "id")
nodes = index(data["nodes"], "id")
scale = data["alignment"]["horizontalMetresPerFoot"]
assert abs(scale - 0.3048) < 1e-8


def floor(p):
    lev = min(levels, key=lambda x: abs(p[2] - x["elevationFeet"]))
    assert abs(lev["elevationFeet"] - p[2]) < 0.05
    return lev["name"].split()[-1]


def length(p):
    return sum(math.dist(x, y) for x, y in zip(p, p[1:])) * scale


def serial(a):
    return (a["f"], a["t"], a["e"], a["k"], compact(a["p"]))


# Prove that the compact undirected representation preserves every direction and point.
assert collections.Counter(serial(q) for q in arcs) == collections.Counter(
    serial(dict(q, f=q["t"], t=q["f"], p=q["p"][::-1])) for q in arcs
)
names = {}
pos = {}
lines = []


def vertex(v, p):
    if v not in names:
        names[v] = len(names)
        pos[v] = p
    assert pos[v] == p and all(math.isfinite(x) for x in p)
    return names[v]


def add(v, w, line, kind, edge, origin):
    assert v != w and len(line) >= 1
    i = vertex(v, line[0])
    j = vertex(w, line[-1])
    if origin:
        assert kind == "walk" and all(p[2] == line[0][2] for p in line)
    lines.append([i, j, kind, edge, origin, length(line), line])


for q in arcs:
    if q["f"] < q["t"]:
        add(q["f"], q["t"], q["p"], q["k"], q["e"], 0)
assert len(lines) * 2 == len(arcs) == 16516
previous = [stops[k]["departVertex"] for k in ks]
current = previous.copy()


def comp():
    best = {}
    for i, j, _, _, _, l, _ in lines:
        for a, b in ((i, j), (j, i)):
            best[a, b] = min(best.get((a, b), math.inf), l)
    ij = list(zip(*best))
    mat = csr_matrix((list(best.values()), ij), shape=(len(names), len(names)))
    nc, labels = connected_components(mat, directed=False)
    return mat, labels


def paths(keys):
    mat, labels = comp()
    indices = np.array([names.get(k, -1) for k in keys])
    valid = indices >= 0
    between = np.zeros((len(keys), len(keys)), bool)
    dist = dijkstra(mat, indices=indices[valid])
    between[np.ix_(valid, valid)] = np.isfinite(dist[:, indices[valid]])
    used = np.array([labels[i] if i >= 0 else -1 for i in indices])
    assert np.array_equal(between, (used[:, None] == used[None, :]) & valid[:, None])
    np.fill_diagonal(between, False)
    return between, used


original, group0 = paths(previous)
assert np.array_equal(original, prior)


def source_id(id):
    return compact([id])


walks = [r for r in report["results"] if "points" in r]
assert len(set(r["id"] for r in walks)) == len(walks)
for r in walks:
    e = edges[r["id"]]
    assert e["enabled"] and e["kind"] == "walk" and e["pointsFeet"] == r["source"]
    assert e["nativeCellId"] == r["cell"] and r["checked"][-1] == "ok"
    assert all(
        e[s] == r[s] and nodes[r[s]]["pointFeet"] == r["points"][i]
        for s, i in [("from", 0), ("to", -1)]
    )
    add(source_id(r["from"]), source_id(r["to"]), r["points"], "walk", r["id"], 1)
spans = load(checks / "spans.json")
for j, r in enumerate(spans):
    assert r["from"] in names and r["to"] in names
    assert all(
        nodes[json.loads(r[k])[0]]["roomKey"] == r["owner"] for k in ("from", "to")
    )
    add(r["from"], r["to"], r["points"], "walk", "flat-span-" + str(j), 2)
mat, labels = comp()
g0 = collections.Counter(group0[group0 != -1]).most_common(1)[0][0]
pop = collections.Counter(labels[names[v]] for v in previous if v)
ent = load(checks / "entrances.json")
mode = {}
for i, k in enumerate(ks):
    if previous[i]:
        mode[k] = "Original stop"
        continue
    r = records[k]
    opts = []
    if r["walkable"] and r["access"] != "staff":
        for n, t in ent[k][0]:
            if (
                not t
                or [n, t] not in ent[k][1]
                or not edges[t]["enabled"]
                or edges[t]["kind"] != "door"
            ):
                continue
            u = source_id(n)
            if (
                u in names
                and pos[u] == nodes[n]["pointFeet"]
                and pop[labels[names[u]]]
                and any(q[2] == "walk" and names[u] in q[:2] for q in lines)
            ):
                opts.append((-pop[labels[names[u]]], 0.0, u, None))
        for b in branches["branches"]:
            if b["key"] != k:
                continue
            assert all([b["terminal"], b["door"]] in side for side in ent[k])
            assert (
                nodes[b["terminal"]]["pointFeet"] == b["points"][0] and b["to"] in names
            )
            num = pop[labels[names[b["to"]]]]
            if num:
                opts.append((-num, b["metres"], b["from"], b))
    if not opts:
        mode[k] = (
            "Staff restriction"
            if r["access"] == "staff"
            else (
                "No verified hall entrance"
                if not ent[k][0]
                else "No cleared hall connection"
            )
        )
        continue
    _, _, u, branch = min(opts, key=lambda x: x[:3])
    if branch:
        assert u not in names
        add(u, branch["to"], branch["points"], "walk", branch["door"], 3)
    mode[k] = "Checked door approach" if branch else "Existing hallway portal"
    current[i] = u
updated, group = paths(current)
assert not np.any(original & ~updated)
main, ncore = collections.Counter(group[group != -1]).most_common(1)[0]
added = updated & ~original
buildings = np.array([r["building"] for r in rows])
inter = buildings[:, None] != buildings[None, :]
assert np.array_equal(group == main, (updated & inter).any(axis=1))
basecore = group0 == g0
newcore = group == main


def count(mask):
    return int(mask.sum())


summary = {
    "directory": len(rows),
    "before": count(basecore),
    "after": ncore,
    "oldStops": sum(bool(k) for k in previous),
    "newTotalStops": sum(bool(k) for k in current),
    "originalDirections": count(original),
    "candidateDirections": count(updated),
    "newDirections": count(added),
    "lostDirections": count(original & ~updated),
    "newInterbuilding": count(inter & added),
    "publicPairsTested": len(rows) * (len(rows) - 1),
    "originalDirectedArcs": len(arcs),
    "newWalks": len(walks),
    "sameHallSpans": len(spans),
    "newLeafPaths": sum(q[4] == 3 for q in lines),
    "heldWalks": len(report["results"]) - len(walks),
    "method": "Indoor walking candidate. No step-free qualification, field certification or publication.",
}
print(json.dumps(summary, indent=2))
dump("summary.json", summary)


def status(id, core, peers):
    return (
        "Campus" if core else "No stop" if not id else "Local" if peers else "Isolated"
    )


directory = []
places = []
for i, (k, r) in enumerate(zip(ks, rows)):
    old = status(previous[i], basecore[i], original[i].any())
    new = status(current[i], newcore[i], updated[i].any())
    number = r["room_number_or_label"]
    v = names.get(current[i], -1)
    directory.append(
        [
            number,
            r["name"],
            r["building"],
            r["directory_floor"],
            old,
            new,
            mode[k],
            int(original[i].sum()),
            int(updated[i].sum()),
            int(added[i].sum()),
            k,
        ]
    )
    places.append(
        [
            number,
            r["name"],
            r["building"],
            r["directory_floor"].split()[-1],
            names.get(previous[i], -1),
            v,
            old,
            new,
            mode[k],
            k,
        ]
    )
table(
    "destinations.csv",
    [
        "Label",
        "Use",
        "Building",
        "Directory floor",
        "Before",
        "After",
        "Endpoint evidence",
        "Prior peers",
        "Current peers",
        "New directions",
        "ID",
    ],
    directory,
)


def report_group(indices):
    return [
        len(indices),
        count(basecore[indices]),
        count(newcore[indices]),
        count(newcore[indices]) - count(basecore[indices]),
        sum(not current[i] for i in indices),
        count(added[indices]),
    ]


build = []
for b in sorted(set(buildings)):
    indices = list(np.where(buildings == b)[0])
    build.append([b, "All", *report_group(indices)])
    for f in sorted(set(places[i][3] for i in indices), key=float):
        build.append([b, f, *report_group([i for i in indices if places[i][3] == f])])
table(
    "coverage.csv",
    [
        "Building",
        "Floor",
        "Entries",
        "Prior campus",
        "Now campus",
        "Gained",
        "No stop",
        "New directions",
    ],
    build,
)
table(
    "walks.csv",
    [
        "Source edge",
        "Native cell",
        "Decision",
        "Length m",
        "Lobby",
        "Matched caps or seam",
        "Independent seam",
        "Path tests",
    ],
    [
        [
            r["id"],
            r["cell"],
            "Accepted" if "points" in r else "Held",
            round(r.get("metres", 0), 3),
            r["lobby"],
            r.get("withJunction", False),
            r.get("independentlyProven", False),
            " / ".join(r["checked"]),
        ]
        for r in report["results"]
    ],
)
dump(
    "network.json",
    dict(
        source=report["sourceHash"],
        arcs=report["arcHash"],
        vertices=list(names),
        positions=list(pos.values()),
        linkFields=["u", "v", "kind", "evidence", "origin", "metres", "pointsFeet"],
        links=lines,
        directory=places,
        summary=summary,
    ),
)
np.savez_compressed(
    out / "pairs.npz", directory=np.array(ks), candidate=updated, baseline=original
)
inds = {k: i for i, k in enumerate(ks)}


def display(p):
    return [round(p[0], 4), round(-p[1], 4)]


rooms = []
for r in records.values():
    rings = [[display(p) for p in ring] for ring in r["ringsFeet"] if len(ring) >= 3]
    if rings:
        rooms.append(
            [
                floor([0, 0, r["elevationFeet"]]),
                inds.get(r["key"], -1),
                int(r["circulation"]),
                rings,
            ]
        )
coords = [[*display(p), floor(p)] for p in pos.values()]


def tag(k, e):
    if k == "elevator":
        return (
            "Lift "
            + e.split(":")[1]
            .removeprefix("unbc-")
            .removesuffix("-lift")
            .replace("-", " ")
            .title()
        )
    return {"stairs": "Stairs", "local-steps": "Local steps", "ramp": "Ramp"}.get(k, "")


links = [
    [i, j, k, o, round(l, 8), [display(q) for q in p[1:-1]], tag(k, e)]
    for i, j, k, e, o, l, p in lines
]
payload = dict(stats=summary, rooms=rooms, places=places, coords=coords, links=links)
if (root / "map.html").exists():
    html = (
        (root / "map.html")
        .read_text()
        .replace("/*ROUTER*/", (root / "router.js").read_text())
        .replace(
            '<script src="viewer.js"></script>',
            "<script>" + (root / "viewer.js").read_text() + "</script>",
        )
        .replace("/*DATA*/", compact(payload).replace("</", "<\\/"))
    )
    (out / "UNBC-Hallways.html").write_text(html)
dump("display.json", payload)
