"""Cross-check component identities and test results. Write the review queue."""

import csv, hashlib, json, sys
from pathlib import Path
from collections import Counter, defaultdict
import numpy as np
import networkx as nx

out, checks, proposals = map(Path, sys.argv[1:])


def read(file):
    return json.loads((out / file).read_bytes())


def sha(b):
    return hashlib.sha256(b).hexdigest()


def save(name, heads, rows):
    with (out / name).open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(heads)
        w.writerows(rows)


summary = read("summary.json")
tests = read("router-tests.json")
engine = read("engine-tests.json")
network = read("network.json")
checked = json.loads((checks / "checked.json").read_bytes())
assert checked["proposalHash"] == sha(proposals.read_bytes())
assert tests["html"] == sha((out / "UNBC-Hallways.html").read_bytes())
assert engine["fileSha256"] == sha((out / "UNBC-indoorRoutes.geojson").read_bytes())
d = network["directory"]
n = len(d)
assert summary == network["summary"]
assert tests["pairs"] == engine["orderedPairs"] == n * (n - 1)
assert engine["lines"] == len(network["links"])
assert engine["stops"] == summary["newTotalStops"]
assert engine["maxDeltaMetres"] < 1e-6
assert engine["candidateHash"] == tests["candidateHash"]
with np.load(out / "pairs.npz", allow_pickle=False) as z:
    assert z["directory"].tolist() == [r[-1] for r in d]
    for mode in ("baseline", "candidate"):
        assert z[mode].shape == (n, n)
        assert sha(z[mode].tobytes()) == tests[mode + "Hash"]
    assert not (z["baseline"] & ~z["candidate"]).any()
    assert int((z["candidate"] & ~z["baseline"]).sum()) == tests["newDirections"]
    candidates = z["candidate"]
graph = nx.Graph()
graph.add_edges_from((link[0], link[1]) for link in network["links"])
which = {v: min(c) for c in nx.connected_components(graph) for v in c}
members = defaultdict(list)
for i, p in enumerate(d):
    if p[5] >= 0:
        members[which[p[5]]].append(i)
    else:
        assert p[7] == "No stop" and not candidates[i].any()
components = sorted(members, key=lambda k: (-len(members[k]), k))
ids = {c: ("Campus" if not j else "Group %02d" % j) for j, c in enumerate(components)}
rows = []
lookup = {}
for c in components:
    indexes = members[c]
    for i in indexes:
        assert set(np.where(candidates[i])[0]) == set(indexes) - {i}
        assert d[i][7] == (
            "Campus"
            if c == components[0]
            else "Local" if len(indexes) > 1 else "Isolated"
        )
        lookup[d[i][-1]] = ids[c]
    group = [d[i] for i in indexes]
    rows.append(
        [
            ids[c],
            len(group),
            ", ".join(sorted(set(p[2] for p in group))),
            ", ".join(sorted(set(p[3] for p in group), key=float)),
            ", ".join(p[0] for p in group[:5]),
        ]
    )
save(
    "groups.csv", ["Network", "Entries", "Buildings", "Floors", "Example labels"], rows
)
save("group-membership.csv", ["ID", "Network"], sorted(lookup.items()))
v = {s: i for i, s in enumerate(network["vertices"])}


def group_of(node):
    idx = v.get(json.dumps([node], separators=(",", ":")))
    if idx is None:
        return "No graph vertex"
    return ids.get(which[idx], "No directory stop")


held = []
for r in checked["results"]:
    if "points" in r:
        continue
    groups = [group_of(r[key]) for key in ("from", "to")]
    assert not any(link[3] == r["id"] for link in network["links"])
    held.append(
        [
            r["cell"],
            *groups,
            ", ".join(sorted(set(r["checked"]))),
            r["from"],
            r["to"],
            r["id"],
        ]
    )
assert len(held) == summary["heldWalks"]
save(
    "held.csv",
    [
        "Native cell",
        "From network",
        "To network",
        "Failed checks",
        "Start node",
        "End node",
        "Source edge",
    ],
    held,
)
examples = tests["reports"]
assert all(p["distance"] is not None for p in examples[:6])
assert all(p["distance"] is None for p in examples[6:])
assert all(p["before"] is None for p in examples[:5])
assert examples[5]["before"] > examples[5]["distance"]
result = dict(
    htmlSha256=tests["html"],
    geojsonSha256=engine["fileSha256"],
    baselineHash=tests["baselineHash"],
    candidateHash=engine["candidateHash"],
    orderedPairs=tests["pairs"],
    classification=dict(Counter(p[7] for p in d)),
    componentsWithStops=len(members),
    physicalLinksByOrigin=dict(Counter(q[4] for q in network["links"])),
    allMatricesMatch=True,
    removedPairs=0,
    heldWalks=len(held),
)
print(json.dumps(result, indent=2))
(out / "confirmed.json").write_text(json.dumps(result, indent=2))
