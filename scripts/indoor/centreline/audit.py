"""Independent delivery check using only the two networks and exported files."""

from pathlib import Path
from hashlib import sha256
import sys, json, csv, math
import numpy as np

root = Path(sys.argv[1])
prior = root / "input"
release = root / "release"
proof = root / "proof"


def read(p):
    return json.loads(p.read_bytes())


def sha(p):
    return sha256(p.read_bytes()).hexdigest()


s = read(release / "summary.json")
eng = read(release / "engine-tests.json")
js = read(release / "router-tests.json")
a = read(prior / "network.json")
b = read(release / "network.json")
assert s == b["summary"]
assert a["source"] == b["source"] and a["arcs"] == b["arcs"]
assert b["vertices"][: len(a["vertices"])] == a["vertices"]
assert len(b["links"]) == eng["lines"] == s["links"]
assert s["candidateHash"] == js["candidateHash"] == eng["candidateHash"]
assert js["html"] == sha(release / "UNBC-Straightened.html")
assert eng["fileSha256"] == sha(release / "UNBC-indoorRoutes.geojson")
for name in ["fit-tests", "splice-tests", "junction-tests", "bridges", "approaches"]:
    p = proof / (name + ".json")
    check = read(proof / (name + ".json.checked"))
    assert check["sourceHash"] == a["source"] and check["inputHash"] == sha(p)
    assert len(check["results"]) == len(read(p))
    if name != "approaches":
        assert set(check["results"]) == {"pass"}
assert (
    len(
        [
            t
            for t in read(proof / "seam-checks.json")
            if not t["failures"] and t["joinedSlab"] and not t["reviewOnly"]
        ]
    )
    == s["seamRepairs"]
)
for i, l in enumerate(a["links"]):
    if l[2] != "walk":
        assert l == b["links"][i]
    replacement = [b["links"][i]]
    for mapping in ["splitLinks", "reusedLinks"]:
        if str(i) in b[mapping]:
            replacement.append(b["links"][b[mapping][str(i)]])
    ends = set()
    for seg in replacement:
        ends.symmetric_difference_update(seg[:2])
    assert ends == set(l[:2])


def components(g):
    neighbors = [set() for p in g["vertices"]]
    for u, v, k, key, origin, length, pts in g["links"]:
        neighbors[u].add(v)
        neighbors[v].add(u)
        assert g["positions"][u] == pts[0] and g["positions"][v] == pts[-1]
        assert (
            abs(sum(math.dist(x, y) for x, y in zip(pts, pts[1:])) * 0.3048 - length)
            < 1e-7
        )
    group = [-1] * len(neighbors)
    for v in range(len(neighbors)):
        if group[v] != -1:
            continue
        todo = [v]
        group[v] = v
        while todo:
            for u in neighbors[todo.pop()]:
                if group[u] < 0:
                    group[u] = v
                    todo.append(u)
    labels = np.array([group[p[5]] if p[5] >= 0 else -1 for p in g["directory"]])
    paths = (labels[:, None] == labels[None, :]) & (labels[:, None] >= 0)
    np.fill_diagonal(paths, False)
    return group, paths, labels


ag, old, al = components(a)
bg, new, bl = components(b)
assert (
    not np.any(old & ~new)
    and int(new.sum()) == s["candidateDirections"]
    and int(old.sum()) == s["originalDirections"]
)
assert (
    sha256(old.tobytes()).hexdigest() == s["baselineHash"]
    and sha256(new.tobytes()).hexdigest() == s["candidateHash"]
)
with np.load(release / "pairs.npz") as f:
    assert np.array_equal(f["baseline"], old) and np.array_equal(f["candidate"], new)
    assert (
        list(f["directory"])
        == [t[-1] for t in a["directory"]]
        == [t[-1] for t in b["directory"]]
    )
with (release / "doors.csv").open(encoding="utf-8-sig") as fp:
    rows = list(csv.DictReader(fp))
assert len(rows) == len({r["Vertex"] for r in rows}) == s["fixedDoorSides"]
for r in rows:
    v = int(r["Vertex"])
    assert a["positions"][v] == b["positions"][v] and not np.any(
        (al == ag[v]) & (bl != bg[v])
    )
    assert int(r["Previous reachable entries"]) == int(np.sum(al == ag[v])) and int(
        r["Current reachable entries"]
    ) == int(np.sum(bl == bg[v]))
g = read(release / "UNBC-indoorRoutes.geojson")
assert g["source_indoor_sha256"] == b["source"]
endpoints = {}
arrivals = {}
seen = set()
for f in g["features"]:
    p = f["properties"]
    geom = f["geometry"]
    if geom["type"] == "Point":
        arrivals[p["space_id"]] = p["vertex"]
        continue
    assert geom["type"] == "LineString"
    i = p["link_id"]
    u, v, k, e, o, m, line = b["links"][i]
    assert i not in seen and p["direction"] == "both" and p["is_accessible"] == False
    assert [u, v, k, o] == [
        p["from_vertex"],
        p["to_vertex"],
        p["hallway_kind"],
        p["origin"],
    ]
    seen.add(i)
    for key, value in [(u, geom["coordinates"][0]), (v, geom["coordinates"][-1])]:
        assert endpoints.setdefault(key, value) == value
assert set(range(len(b["links"]))) == seen and all(
    int(r["Vertex"]) in endpoints for r in rows
)
assert arrivals == {t[-1]: t[5] for t in b["directory"] if t[5] >= 0}
print(
    "PASS",
    len(rows),
    "original door sides and",
    len(seen),
    "exported lines;",
    len(arrivals),
    "stops;",
    int(new.sum()),
    "reachable directions;",
    int((old & ~new).sum()),
    "lost.",
)
