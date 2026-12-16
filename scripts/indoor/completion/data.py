import json, os
from collections import Counter, defaultdict
from pathlib import Path

r = Path(os.environ["R"])
raw = Path(os.environ["H"]) / "raw.json"
net = json.load(open(r / "release/network.json"))
d = net["directory"]
v = list(map(json.loads, net["vertices"]))
p = net["positions"]
l = net["links"]
rooms = {q["k"]: q for q in json.load(open(r / "rooms.json"))}
doors = {q[0]: q for q in json.load(open(r / "doors.json"))}
nd = {q["id"]: q for q in json.load(open(r / "nodes.json"))}
e = {q["id"]: q for q in json.load(open(r / "edges.json"))}
ent = json.load(open(r / "input/entrances.json"))
import networkx as nx
import math, hashlib, csv, itertools

B = Path(os.environ["B"])


def read(name):
    return json.loads((B / name).read_bytes())


def save(name, q):
    (B / name).write_text(
        json.dumps(q, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    )


def digest(f):
    return hashlib.sha256(f.read_bytes()).hexdigest()


rec = {q["key"]: q for q in read("test/model-rooms.json")}
policy = read("test/policy.json")
assert policy["sourceHash"] == net["source"]
eligible = {q["e"]: q for q in policy["policy"] if not q["block"]}
assert len(eligible) * 2 == sum(not q["block"] for q in policy["policy"])
rels = {q["e"]: q for q in policy["policy"] if q["f"] == e[q["e"]]["from"]}
edges = {q["e"]: q for q in policy["policy"] if q["t"] == e[q["e"]]["from"]}
for k, t in eligible.items():
    assert (
        not rels[k]["block"]
        and not edges[k]["block"]
        and set(rels[k]["r"]) == set(edges[k]["r"])
    )
vs = defaultdict(set)
for i, t in enumerate(v):
    if len(t) == 1 and t[0] in nd:
        vs[t[0]].add(i)
    if t[0] == "hallway-entrance":
        for node, door in ent[t[1]][0]:
            if nd[node]["pointFeet"] == p[i]:
                vs[node].add(i)
# Only identical source points can attach unmodified model paths.
coord = {
    n: min(j for j in js if nd[n]["pointFeet"] == p[j])
    for n, js in vs.items()
    if any(nd[n]["pointFeet"] == p[j] for j in js)
}


def graph(L):
    g = nx.Graph()
    for j, (a, b, k, ev, o, m, ps) in enumerate(L):
        if not g.has_edge(a, b) or g[a][b]["weight"] > m:
            g.add_edge(a, b, weight=m, j=j)
    return g


def groups(g):
    return {
        u: j
        for j, s in enumerate(sorted(nx.connected_components(g), key=len, reverse=True))
        for u in s
    }


g = graph(l)
comp = groups(g)
bad = [t for t in d if t[7] != "Campus"]


def length(line):
    return 0.3048 * sum(math.dist(a, b) for a, b in zip(line, line[1:]))


def table(name, headers, rows):
    with open(
        B / "release" / (name + ".csv"), "w", encoding="utf-8-sig", newline=""
    ) as f:
        t = csv.writer(f)
        t.writerow(headers)
        t.writerows(rows)


def proof(tasks, key):
    import time

    path = B / "test"
    z = 1
    while (path / f"batch{z}.json").exists():
        z += 1
    name = path / f"batch{z}.json"
    (path / "tmp").write_text(json.dumps(tasks, separators=(",", ":")))
    (path / "tmp").rename(name)
    ack = Path(str(name) + ".checked")
    for _ in range(2400):
        if ack.exists():
            break
        time.sleep(0.4)
    q = json.loads(ack.read_bytes())
    assert (
        q["sourceHash"] == net["source"]
        and q["inputHash"] == digest(name)
        and len(q["results"]) == len(tasks)
    )
    (B / (key + ".json")).write_bytes(name.read_bytes())
    (B / (key + ".json.checked")).write_bytes(ack.read_bytes())
    print(key, z, Counter(q["results"]), flush=True)
    return q["results"]
