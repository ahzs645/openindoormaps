from metrics import *
from collections import Counter

release = B / "release"
oldDisplay = json.load(open(r / "release/display.json"))
original = json.load(open(r / "input/display.json"))
previous = {"coords": oldDisplay["coords"], "links": oldDisplay["links"]}
origin = {"coords": original["coords"], "links": original["links"]}
level = {
    t["elevationFeet"]: t["name"].split()[-1]
    for t in json.load(open(r / "levels.json"))
}


def xy(t):
    return [round(t[0], 7), round(-t[1], 7)]


points = [xy(q) + [level[q[2]]] for q in P]
draw = []
added = []
for j, (u, w, k, s, o, t, pts) in enumerate(L):
    assert P[u] == pts[0] and P[w] == pts[-1] and abs(length(pts) - t) < 1e-7
    if j < len(l):
        assert l[j][:5] == L[j][:5]
        if k != "walk":
            assert L[j] == l[j]
    if o >= 12:
        assert s in eligible and s not in held
        assert pts == e[s]["pointsFeet"] or pts == e[s]["pointsFeet"][::-1]
        if o == 12:
            assert not eligible[s]["r"]
    label = previous["links"][j][6] if j < len(l) else ""
    req = eligible[s]["r"] if o >= 12 else []
    draw.append(
        [u, w, k, int(o >= 8), round(t, 10), [xy(q) for q in pts[1:-1]], label, o, req]
    )
    if o >= 8:
        added.append(
            [
                j,
                o,
                k,
                u,
                w,
                level[P[u][2]],
                round(t, 4),
                s,
                ", ".join(rooms[x]["t"] or rooms[x]["n"] for x in req),
            ]
        )
table(
    "links",
    [
        "Link",
        "Origin",
        "Kind",
        "From",
        "To",
        "Floor",
        "Metres",
        "Source",
        "Owner checks",
    ],
    added,
)
# Independently verify the original three-dimensional station positions and the
# complete set of reachable destinations behind each door.
beforeGraph = groups(graph(l))
directGraph = groups(graph(L[:basesize]))
extendedGraph = groups(graph(L))


def neighbors(cc, rows):
    q = defaultdict(set)
    for t in rows:
        if t[5] >= 0:
            q[cc[t[5]]].add(t[9])
    return q


n0, n1, n2 = (
    neighbors(beforeGraph, d),
    neighbors(directGraph, strictD),
    neighbors(extendedGraph, D),
)
with (r / "release/doors.csv").open(encoding="utf-8-sig") as fp:
    sides = list(csv.DictReader(fp))
log = []
for row in sides:
    i = int(row["Vertex"])
    assert P[i] == p[i]
    x, y, z = n0[beforeGraph[i]], n1[directGraph[i]], n2[extendedGraph[i]]
    assert x <= y <= z
    log.append(
        [
            row["Building"],
            row["Floor"],
            i,
            row["Source door side"],
            len(x),
            len(y),
            len(z),
            "Unchanged",
            "Preserved",
        ]
    )
table(
    "doors",
    [
        "Building",
        "Floor",
        "Vertex",
        "Door side",
        "Prior entries",
        "Direct entries",
        "Model entries",
        "XYZ",
        "Prior connections",
    ],
    log,
)
# Verify the screenshot location in the physical graph and guard against a
# visually straight paint layer hiding a real detour.
routeGraph = graph(L[:basesize])


def ix(code):
    return next(i for i, t in enumerate(D) if t[0] == code)


route = nx.shortest_path(
    routeGraph, strictD[ix("03-014")][5], strictD[ix("03-2068")][5], weight="weight"
)
ids = [routeGraph[u][w]["j"] for u, w in zip(route, route[1:])]
print("example", route[-20:], ids[-20:])
assert through in ids and 5526 not in ids
axis = [P[q] for q in [2374, 2748, 2744, 4026, 2742]] + [L[7626][6][1]]
cross = lambda a, b, c: abs(
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
) / math.dist(a, b)
deviation = max(cross(axis[0], axis[-1], q) for q in axis)
assert deviation < 1e-9 and abs(axis[0][1] - axis[-1][1]) * 0.3048 < 0.002
assert all(i in ids for i in [8344, through, 7707, 7627, 7626])
save(
    "release/bend.json",
    dict(
        door=l[5526][3],
        oldDoor=l[5526][6],
        alternative=axis,
        priorSideOffsetMetres=abs(p[2745][1] - p[2748][1]) * 0.3048,
        axisLengthMetres=length(axis),
        maxDeviationMetres=deviation * 0.3048,
        routeLinks=ids,
        routeMetres=float(h[ix("03-014"), ix("03-2068")]),
        checkedGeometry=changes,
    ),
)
# Full source graph census, not just currently drawn paths.
full = nx.Graph()
for s, q in eligible.items():
    x = e[s]
    full.add_edge(x["from"], x["to"])
full.add_edges_from([("@", n) for n, i in coord.items() if beforeGraph[i] == 0])
cc = nx.node_connected_component(full, "@")
sections = groups(full)
nativeParts = {t[9]: sections.get(rec[t[9]].get("arrival")) for t in D}
assert len([t for t in D if t[7] != "Campus" and rec[t[9]].get("arrival") in cc]) == 0
# Also check stops whose room record has no arrival. For the remaining
# entries no owned vertex or usable external entrance reaches a main root.
unsettled = {t[9] for t in D if t[7] != "Campus"}
assert not any(nd[n]["roomKey"] in unsettled for n in cc if n != "@")
assert not any(
    n in cc and (not portal or portal in eligible)
    for k in unsettled
    for n, portal in ent[k][0]
)
auditGraph = graph(L)
campusPaths = nx.single_source_dijkstra_path(
    auditGraph, D[ix("03-014")][5], weight="weight"
)
blocked = defaultdict(set)
doorsFor = defaultdict(set)
for s, t in rels.items():
    x = e[s]
    for k in {nd[x["from"]]["roomKey"], nd[x["to"]]["roomKey"]}:
        if t["block"]:
            blocked[k].update(t["block"])
        if x["kind"] in ("door", "opening") and s in eligible:
            doorsFor[k].add(s)


def cause(t):
    k = t[9]
    z = rec[k]
    arr = z.get("arrival")
    if z["access"] == "staff":
        return (
            "Staff restriction",
            "Keep restricted. A reviewed change in access is required.",
        )
    if "native-floor-hole" in blocked[k]:
        return (
            "Opening in floor",
            "Verify the landing and the floor opening at the original doorway.",
        )
    if "native-circulation-proof" in blocked[k]:
        return (
            "Failed circulation check",
            "Resolve the failed walking surface in the source model and recompile.",
        )
    if z["stair"]:
        if "disabled" in blocked[k]:
            return (
                "Disabled stair",
                "Confirm landing, flight and rise geometry before enabling this stair.",
            )
        return (
            "Missing stair access",
            "Verify a supported landing, approach and floor connection.",
        )
    if not arr and not doorsFor[k]:
        return (
            "No verified entrance",
            "Match the room to a measured door or reviewed open entrance and a supported arrival.",
        )
    if not arr:
        return (
            "Missing arrival",
            "Confirm a safe arrival on this level and its connection to the entrance.",
        )
    if t[7] == "Local":
        return (
            "Local network only",
            "Verify a public exit from this isolated section into the campus network.",
        )
    return (
        "Detached arrival",
        "The model has an arrival but no connected public exit. Verify the door and hallway side.",
    )


def outcome(i):
    t = D[i]
    u = strictD[i]
    if d[i][7] == "Campus":
        return "Previously connected"
    if u[7] == "Campus":
        return "New direct route"
    if t[7] == "Campus":
        return "Room access review"
    return "Unresolved"


roster = []
places = []
breakdown = Counter()
for i, (t, u) in enumerate(zip(D, strictD)):
    k = t[9]
    status = outcome(i)
    ev, n, entry, steps = reports.get(k, ["Existing route", None, None, []])
    why, what = ("", "")
    if t[7] != "Campus":
        why, what = cause(t)
        breakdown[why] += 1
    elif status == "Room access review":
        routeToRoom = campusPaths[t[5]]
        steps = [
            auditGraph[x][y]["j"]
            for x, y in zip(routeToRoom, routeToRoom[1:])
            if auditGraph[x][y]["j"] >= basesize
        ]
        assert steps
        why = "Access check required"
        what = "Use only after checking access to the rooms on the selected trip."
    elif status == "New direct route":
        why = ev
        what = "Verify the arrival and door access on site."
    if status == "New direct route":
        assert all(set(eligible[L[j][3]]["r"]) <= {k} for j in steps if L[j][4] >= 12)
    others = sorted(
        set(
            rooms[x]["t"] or rooms[x]["n"]
            for j in steps
            if L[j][4] >= 12
            for x in eligible[L[j][3]]["r"]
            if x != k
        )
    )
    if status == "Room access review" and ev.startswith("Outside door"):
        why = "Outside door only"
        what = "Confirm access through 03-2041. Stop outside the stair door. The flight is disabled."
    if status == "Room access review" and not others:
        assert t[0] == "03-1101"
        what = "Check access to the entrance itself. Its saved stop is in a separate local section."
    if status == "Unresolved":
        others = []
    roster.append(
        [
            t[0],
            t[1],
            t[2],
            t[3],
            d[i][7],
            u[7],
            t[7],
            status,
            why,
            what,
            ", ".join(others),
            len(doorsFor[k]),
            ", ".join(sorted(blocked[k])),
            rec[k].get("arrival", ""),
            str(nativeParts[k]) if nativeParts[k] != None else "",
            k,
        ]
    )
    places.append(u + [t[5], t[7], t[8], old["directory"][i][5], why, what])
assert len(places) == 1606 and sum(breakdown.values()) == 116
headers = [
    "Entry",
    "Name",
    "Building",
    "Floor",
    "Previous",
    "Direct",
    "With room access",
    "Outcome",
    "Evidence",
    "Follow-up",
    "Rooms to check from 03-014",
    "Source portals",
    "Source vetoes",
    "Saved arrival",
    "Model group",
    "Record ID",
]
for name, rows in [
    ("directory", roster),
    ("review-658", [q for q in roster if q[4] != "Campus"]),
    ("outstanding", [q for q in roster if q[7] == "Unresolved"]),
]:
    table(name, headers, rows)
print("breakdown", breakdown)
floors = []
with (r / "release/floors.csv").open(encoding="utf-8-sig") as fp:
    for row in csv.DictReader(fp):
        group = [q for q in roster if q[2:4] == [row["Building"], row["Floor"]]]
        floors.append(
            [
                row["Building"],
                row["Floor"],
                len(group),
                sum(q[4] == "Campus" for q in group),
                sum(q[5] == "Campus" for q in group),
                sum(q[7] == "Room access review" for q in group),
                sum(q[6] == "Campus" for q in group),
                sum(q[7] == "Unresolved" for q in group),
            ]
        )
table(
    "floors",
    [
        "Building",
        "Floor",
        "Entries",
        "Previous",
        "Direct now",
        "Access review",
        "With room access",
        "Unresolved",
    ],
    floors,
)
assert [sum(x[j] for x in floors) for j in range(2, 8)] == [
    len(d),
    948,
    stats["direct"],
    stats["model"] - stats["direct"],
    stats["model"],
    116,
]
# Furthest increased and corrected trip for every origin, plus a full
# pair matrix so a reviewer can look up any specific comparison.
comparisons = []
for i, q in enumerate(D):
    mask = np.isfinite(a[i])
    dest = np.where(mask)[0]
    if not len(dest):
        continue
    w = dest[np.argmax(b[i, dest] - a[i, dest])]
    comparisons.append(
        [
            q[0],
            D[w][0],
            *map(
                lambda z: round(z, 4),
                [
                    a[i, w],
                    b[i, w],
                    h[i, w],
                    shortest[i, w],
                    b[i, w] - a[i, w],
                    shortest[i, w] - a[i, w],
                ],
            ),
            q[9],
            D[w][9],
        ]
    )
table(
    "distances",
    [
        "From",
        "To",
        "Initial m",
        "Previous m",
        "Revised m",
        "Shortest m",
        "Previous increase m",
        "Final increase m",
        "From ID",
        "To ID",
    ],
    sorted(comparisons, key=lambda x: -x[6]),
)
np.savez_compressed(
    release / "distances.npz",
    keys=np.array([t[9] for t in D]),
    initial=a,
    previous=b,
    direct=h,
    shortest=shortest,
    withRoomAccess=m,
)
for tag, mat in [("Hallways", h), ("Room-access", m)]:
    save("release/" + tag + "/router-tests.json", dict(candidateHash=fingerprint(mat)))
stats.update(
    entries=1606,
    breakdown=breakdown,
    pairChecks=len(D) * (len(D) - 1),
    origDoors=len(log),
    originalCrossings=sum(t[2] == "door" for t in l),
    directLinks=basesize,
    modelLinks=len(L),
    status=Counter(t[7] for t in D),
    shortcuts=sum(t[4] == 10 for t in L),
    gapLinks=sum(t[4] == 9 for t in L),
)
save("release/summary.json", stats)
save("release/branches.json", reports)
save(
    "release/display.json",
    dict(
        rooms=oldDisplay["rooms"],
        places=places,
        coords=points,
        links=draw,
        previous=previous,
        initial=origin,
        doors=oldDisplay["doors"],
        stats=stats,
        cut=basesize,
        hidden=suppressed,
        ownerNames={k: rm["t"] or rm["n"] for k, rm in rooms.items()},
    ),
)
save(
    "release/expected.json",
    {
        key: fingerprint(val)
        for key, val in [("initial", a), ("previous", b), ("direct", h), ("model", m)]
    },
)
