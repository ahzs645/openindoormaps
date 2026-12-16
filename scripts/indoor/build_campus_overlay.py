#!/usr/bin/env python3
"""Compile the ordinary-walking preview for a matching OpenIndoorMaps project.

The source graph stays intact. This one-way build uses only its drawing points,
public topology and numbered arrival anchors. It never infers a passage from
overlapping XY coordinates, room polygons or proximity across floors.
"""

import argparse
import collections
import csv
import hashlib
import heapq
import json
from pathlib import Path

MODEL = "8c294549ee667ed7aba38f1f4f3a53514dae7544af97f0157ee8187dd8702178"
ROOMS = "fa8412e7c44aa16c083cb4dd5238a533c4dfeff62f818ae855bb0968c600a5a9"
# The hallway graph uses the local height tags on these physical Revit planes.
LEVELS = {
    "0.5": 1450417,
    "1": 311,
    "1.25": 1487816,
    "2": 694,
    "3": 400176,
    "3.5": 1487353,
    "4": 402367,
}
# Ordinary walking only. Keep the default operational cautions separate from
# permission-only links. Unrecognized flags require review before display.
CAUTIONS = frozenset({"03-1101", "05-306", "shutter"})
WALK_FLAGS = (
    frozenset(
        {
            "03-2007A",
            "03-2078A",
            "03-3007B",
            "03-3073B",
            "03-3087A",
            "low",
            "1951047",
            "2315416",
        }
    )
    | CAUTIONS
)
# Both ends of a connector need an owner even if a level has no room number there.
# In particular the west ramp and steps reach 09 on an unnumbered upper approach.
OWNERS = {
    "1696006": "03",
    "2140032": "04",
    "1588220": "04",
    "1587605": "04",
    "1586431": "04",
    "1643796": "09",
    "1644499": "09",
    "1622190": "07/08",
    "1620957": "07/08",
    "1949419": "07/08",
    "unbc-03-lift": "03",
    "unbc-04-lift": "04",
    "unbc-library-lift": "05",
    "unbc-05-library-east-lift": "05",
    "unbc-agora-conference-lift": "07/06",
    "unbc-tea-lab-lift": "08",
    "unbc-09-lift": "09",
    "unbc-10-west-lift": "10",
    "unbc-10-east-lift": "10",
}


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def read_rows(path):
    with path.open(encoding="utf-8-sig", newline="") as file:
        return list(csv.DictReader(file))


def ranks(data, links, secondary):
    edges, points = data["e"], data["v"]
    raised, hidden = set(), set()
    for r in links:
        i = int(r["Edge"])
        e = edges[i]
        check(
            e.get("layer") == "spur"
            and points[e["a"]][2] == r["Native"]
            and {e["a"], e["b"]} == {int(r["A"]), int(r["B"])}
            and abs(e["m"] - float(r["Length m"])) < 0.0001,
            f"Stale corridor promotion at edge {i}",
        )
        raised.add(i)
    # A visible way around a hidden shortcut can end with the short lead
    # to a room door. Keep the lead narrow. It must reach a binding for
    # a direct arrival through an ordinary, same-plane approach.
    door_stops = {
        u
        for place in data.get("places", [])
        for u, _ in place.get("doors", [])
        if u in place.get("d", [])
    }
    approach_nodes = set(door_stops)
    for e in edges:
        if e.get("layer") == "spur" and eligible(e) and e.get("k") == "walk":
            a, b = e["a"], e["b"]
            if points[a][2] == points[b][2] and {a, b} & door_stops:
                approach_nodes.update((a, b))
    for r in secondary:
        for kind in ("Secondary", "Default"):
            ids = list(map(int, r[kind + " edges"].split()))
            nodes = list(map(int, r[kind + " nodes"].split()))
            check(len(ids) + 1 == len(nodes) and ids, "Missing alternate path")
            for i, a, b in zip(ids, nodes, nodes[1:]):
                e = edges[i]
                check(
                    (
                        e.get("layer") == "path"
                        or (
                            kind == "Default"
                            and (
                                i in raised
                                or (
                                    e.get("layer") == "spur"
                                    and set(e) == {"a", "b", "m", "k", "layer"}
                                    and bool({a, b} & approach_nodes)
                                )
                            )
                        )
                    )
                    and eligible(e)
                    and points[b][2] == r["Native"]
                    and e["k"] == "walk"
                    and points[a][2] == r["Native"]
                    and {a, b} == {e["a"], e["b"]},
                    f"Stale alternate path at edge {i}",
                )
            if kind == "Secondary":
                hidden.update(ids)
    return raised, hidden


def eligible(edge):
    return (
        not {"option", "need", "within", "staff", "controlled", "permission"}
        & edge.keys()
        and set(edge.get("flags", ())) <= WALK_FLAGS
    )


def components(data, hidden):
    """Reference component of ordinary walking. Uncertain lift stops are unmarked.
    They keep the mapped same-floor hallways of the raised 06 wing visible.
    """
    adj = collections.defaultdict(list)
    horizontal, changes = {}, []
    for i, e in enumerate(data["e"]):
        if i in hidden or not eligible(e):
            continue
        a, b = e["a"], e["b"]
        if "change" in e:
            t = data["t"][e["change"]]
            check(
                t["edge"] == i and (t["a"], t["b"], t["k"]) == (a, b, e["k"]),
                f"Transfer {i} no longer matches",
            )
            if (
                "option" in t
                or t.get("service") != "Campus through"
                or t["k"] not in {"elevator", "stairs", "ramp", "local-steps"}
                or t["id"] not in OWNERS
                or not eligible(t)
            ):
                continue
            if t.get("uncertain") and t["k"] != "elevator":
                continue
            changes.append(t)
        elif e.get("layer") in {"path", "spur"} and e["k"] in {
            "door",
            "walk",
            "opening",
            "sill",
        }:
            check(data["v"][a][2] == data["v"][b][2], f"Planar edge {i} changes plane")
            horizontal[i] = e
        else:
            continue
        adj[a].append(b)
        adj[b].append(a)
    ref = data["places"][data["reference"]]
    check(ref["status"] == "Direct" and ref["d"], "Missing public anchor")
    seen = {ref["d"][0]}
    todo = list(seen)
    for n in todo:
        for other in adj[n]:
            if other not in seen:
                seen.add(other)
                todo.append(other)
    planar = {i: e for i, e in horizontal.items() if e["a"] in seen}
    check(planar, "No public hallways from the reference")
    return planar, [t for t in changes if t["a"] in seen]


def building_scopes(data, planar, changes):
    """Infer display filters only. Each public vertex inherits the nearest
    direct arrival's building along its own planar path. Crossings belong to
    both adjacent scopes. These tags never create or constrain a route.
    """
    adj = collections.defaultdict(list)
    for e in planar.values():
        a, b = e["a"], e["b"]
        adj[a].append((b, e["m"]))
        adj[b].append((a, e["m"]))
    seeds = []
    for p in data["places"]:
        if p["status"] == "Direct":
            seeds.extend((0, 1, p["b"], a) for a in p["d"] if a in adj)
    for t in changes:
        owners = OWNERS[t["id"]].split("/")
        for a in (t["a"], t["b"]):
            b = owners[0] if data["v"][a][2] == "1" else owners[-1]
            seeds.append((0, 0, b, a))
    heapq.heapify(seeds)
    name = {}
    while seeds:
        dist, priority, b, u = heapq.heappop(seeds)
        if u in name:
            continue
        name[u] = b
        for v, w in adj[u]:
            if v not in name:
                heapq.heappush(seeds, (dist + w, priority, b, v))
    check(set(adj) <= name.keys(), "Unassigned building scope")
    return name


def xy(point):
    # Revit feet, north-up. Keep 0.003 mm precision at the rendering boundary.
    return [round(point[0], 5), round(-point[1], 5)]


def build(data, links, secondary, source):
    check(
        source["modelSha256"] == MODEL and source["roomsSha256"] == ROOMS,
        "Wrong source model or room metadata",
    )
    check(
        data["version"] == 1 and "Local feet with chart Y down" in data["unit"],
        "Unexpected graph coordinates",
    )
    raised, hidden = ranks(data, links, secondary)
    planar, changes = components(data, hidden)
    owner = building_scopes(data, planar, changes)
    groups = collections.defaultdict(list)
    v = data["v"]
    for i, e in planar.items():
        a, b = e["a"], e["b"]
        level = LEVELS[v[a][2]]
        scope = tuple(sorted({owner[a], owner[b]}))
        role = "trunk" if e["layer"] == "path" or i in raised else "approach"
        warning = next((f for f in e.get("flags", []) if f in CAUTIONS), "")
        points = [xy(v[a]), *map(xy, e.get("via", [])), xy(v[b])]
        check(points[0] != points[-1], f"Collapsed display edge {i}")
        # Compact [edge index, x, y, ..., x, y]. Retain every native waypoint.
        groups[level, scope, role, warning].append([i, *(n for p in points for n in p)])
    lines = [
        dict(levelId=level, buildings=scope, role=role, warning=warning, lines=group)
        for (level, scope, role, warning), group in sorted(groups.items())
    ]
    stops = collections.defaultdict(dict)
    short = []
    for t in changes:
        if t.get("uncertain"):
            continue
        a, b = t["a"], t["b"]
        la, lb = (LEVELS[v[u][2]] for u in (a, b))
        if t["k"] in {"ramp", "local-steps"}:
            path = [xy(v[a]), *map(xy, data["e"][t["edge"]].get("via", [])), xy(v[b])]
            short.append(
                dict(
                    id=t["id"],
                    edgeId=t["edge"],
                    kind=t["k"],
                    levels=[la, lb],
                    buildings=[owner[a], owner[b]],
                    path=path,
                    landingName={
                        "1620957": "Curved steps",
                        "1949419": "Side steps",
                        "1644499": "West steps",
                    }.get(t["id"]),
                )
            )
        else:
            stops[t["id"], t["k"], a][t["edge"]] = lb
            stops[t["id"], t["k"], b][t["edge"]] = la
    pins = [
        dict(
            id=i,
            kind=kind,
            levelId=LEVELS[v[node][2]],
            building=owner[node],
            point=xy(v[node]),
            targets=sorted(targets.values()),
            edgeIds=sorted(targets),
        )
        for (i, kind, node), targets in sorted(stops.items())
    ]
    return dict(
        source={"modelSha256": MODEL, "roomsSha256": ROOMS},
        groups=lines,
        stops=pins,
        short=short,
    )


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    for option in ("graph", "links", "secondary", "source", "out"):
        cli.add_argument("--" + option, required=True, type=Path)
    args = cli.parse_args()
    facts = json.loads(args.source.read_bytes())
    source = facts.get("source", facts)
    if "nativeLevels" in facts:
        levels = {r["name"]: r["id"] for r in facts["nativeLevels"]}
        check(
            all(levels["Floor " + k] == v for k, v in LEVELS.items()),
            "Source floor IDs changed",
        )
    payload = build(
        json.loads(args.graph.read_bytes()),
        read_rows(args.links),
        read_rows(args.secondary),
        source,
    )
    payload["graphSha256"] = hashlib.sha256(args.graph.read_bytes()).hexdigest()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(
        json.dumps(payload, separators=(",", ":"), allow_nan=False) + "\n",
        encoding="utf-8",
    )
    print(
        "segments",
        sum(len(line) // 2 - 1 for g in payload["groups"] for line in g["lines"]),
        "lines",
        sum(len(g["lines"]) for g in payload["groups"]),
        "stops",
        len(payload["stops"]),
        "short",
        len(payload["short"]),
        "bytes",
        args.out.stat().st_size,
    )


if __name__ == "__main__":
    main()
