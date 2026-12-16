"""Write a filterable coverage, gap and route-check workbook for the candidate."""

from pathlib import Path
import sys, csv, json
from collections import Counter
import xlsxwriter

root = Path(sys.argv[1])


def rows(file):
    with (root / (file + ".csv")).open(encoding="utf-8-sig") as f:
        return list(csv.reader(f))


def js(s):
    return json.loads((root / (s + ".json")).read_bytes())


stats, tests, engine = map(js, ["summary", "router-tests", "engine-tests"])
coverage = rows("coverage")
directory = rows("destinations")
groups = rows("groups")
membership = dict(rows("group-membership")[1:])
walks = rows("walks")
held = rows("held")
book = xlsxwriter.Workbook(
    root / "UNBC-Hallway-coverage.xlsx",
    {"strings_to_urls": False, "strings_to_formulas": False},
)
book.set_properties(
    {
        "title": "UNBC | Hallway connections",
        "comments": "Walking network for review • Prince George",
    }
)


def fmt(**opts):
    return book.add_format(
        dict(
            font_name="Calibri",
            font_size=11,
            valign="vcenter",
            font_color="#173A44",
            **opts
        )
    )


title = book.add_format(
    dict(
        font_name="Calibri",
        font_size=17,
        bold=True,
        font_color="#FFFFFF",
        bg_color="#103D39",
        valign="vcenter",
        indent=1,
    )
)
sub = fmt(text_wrap=True, indent=1, bg_color="#E7F3EE")
hdr = book.add_format(
    dict(
        font_name="Calibri",
        font_size=11,
        font_color="#FFFFFF",
        bg_color="#166B5B",
        bold=True,
        valign="vcenter",
        indent=1,
    )
)
styles = {}


def style(c="#FFFFFF", kind="", bold=False):
    key = c, kind, bold
    if key not in styles:
        styles[key] = fmt(
            bg_color=c, indent=1, bold=bold, **({"num_format": kind} if kind else {})
        )
    return styles[key]


def sheet(
    name,
    heading,
    note,
    heads,
    widths,
    records,
    *,
    frozen=1,
    numbers=(),
    meters=(),
    percents=(),
    gains=(),
    status=(),
    total=False
):
    assert len(heads) == len(widths)
    ws = book.add_worksheet(name)
    cols = len(heads)
    ws.hide_gridlines(2)
    ws.set_zoom(90)
    ws.set_tab_color(
        "#CC7B38" if name in ("Outstanding", "Held walks", "Groups") else "#15775C"
    )
    ws.set_landscape()
    ws.fit_to_pages(1, 0)
    ws.repeat_rows(0, 3)
    ws.set_footer("&LUNBC    /    Hallway review&R&P    /    &N")
    for i, w in enumerate(widths):
        ws.set_column(i, i, w)
    ws.merge_range(0, 0, 0, cols - 1, heading, title)
    ws.merge_range(1, 0, 1, cols - 1, note, sub)
    ws.set_row(0, 38)
    ws.set_row(1, 40)
    ws.set_row(2, 6)
    ws.set_row(3, 27)
    ws.write_row(3, 0, heads, hdr)
    ws.freeze_panes(4, frozen)
    ws.autofilter(3, 0, len(records) + 3 - int(total), cols - 1)
    for i, row in enumerate(records, 4):
        bold = total and i == len(records) + 3
        ws.set_row(i, 24 if bold else 20)
        assert len(row) == cols
        for j, x in enumerate(row):
            c = "#D8EAE7" if bold else ("#F1F6F6" if i % 2 else "#FFFFFF")
            n = ""
            if x != "" and x is not None:
                if j in numbers:
                    x, n = int(x), "#,##0"
                if j in percents:
                    x, n = float(x), "0.0%"
                if j in meters:
                    x, n = float(x), '0.0" m"'
                if j in gains and x > 0:
                    c = "#D9F2E4"
                if j in status:
                    c = {
                        "Local": "#FEF1D3",
                        "Campus": "#D9F2E4",
                        "No stop": "#FAE9DF",
                        "Isolated": "#F6DFCF",
                        "Accepted": "#D9F2E4",
                        "Held": "#FAE9DF",
                        "New route": "#D9F2E4",
                        "Unavailable": "#FAE9DF",
                        "Shorter": "#E0EDFF",
                    }.get(x, c)
            ws.write(i, j, x, style(c, n, bold))
    return ws


names = [
    "CJMH",
    "Research Lab",
    "Library",
    "Conference",
    "Agora",
    "Teaching Lab",
    "Medical",
    "Teaching & Learning",
]


def assemble(r):
    b, l, n, o, t, g, z, d = r
    return [
        b,
        names[int(b) - 3],
        l,
        int(n),
        int(o),
        int(t),
        int(g),
        int(t) / int(n),
        int(n) - int(t) - int(z),
        int(z),
        int(d),
    ]


byb = [assemble(r) for r in coverage[1:] if r[1] == "All"]
byf = [assemble(r) for r in coverage[1:] if r[1] != "All"]
for subset in (byb, byf):
    assert sum(r[5] for r in subset) == stats["after"]
    assert sum(r[10] for r in subset) == stats["newDirections"]
total = ["All", "Prince George", "All"] + [sum(r[j] for r in byb) for j in range(3, 11)]
total[7] = total[5] / total[3]
heads = [
    "Building",
    "Name",
    "Floor",
    "Entries",
    "Prior campus",
    "Now campus",
    "Gained",
    "Now / all",
    "Other stops",
    "No stop",
    "New directions",
]
for i, rr in enumerate([byb, byf]):
    sheet(
        ["By building", "By floor"][i],
        [
            "UNBC   /   Hallway network by building",
            "UNBC   /   Coverage by directory floor",
        ][i],
        [
            "855 of 1,606 entries now connect across buildings, up from 685. Other stops serve local groups or stand alone. New directions count each origin and destination in order. All figures describe model checks only.",
            "Directory floors include split levels. A floor with no campus connection may still have local routes. Use Groups and Outstanding to find the affected room numbers.",
        ][i],
        heads,
        [14, 27, 11, 13, 18, 18, 13, 14, 17, 14, 20],
        rr + [total],
        frozen=2,
        numbers=(3, 4, 5, 6, 8, 9, 10),
        gains=(6,),
        percents=(7,),
        total=True,
    )

trips = []
for t in tests["reports"]:
    before = t["before"]
    after = t["distance"]
    status = (
        "Unavailable"
        if after is None
        else (
            "New route"
            if before is None
            else "Shorter" if before > after else "Connected"
        )
    )
    trips.append(
        [
            t["from"],
            t["to"],
            status,
            before,
            after,
            t.get("added"),
            " → ".join(l[0] for l in t.get("legs", [])),
            " • ".join(l[2] for l in t.get("legs", []) if l[2]),
        ]
    )
sheet(
    "Test trips",
    "Walking examples   /   Compare the same stops",
    "Distances include floor changes. A blank distance means no supported route. The last three examples check that the map withholds directions when the entrance is unresolved.",
    [
        "From",
        "To",
        "Result",
        "Atlas",
        "Extended",
        "New links",
        "Physical floors",
        "Transfers",
    ],
    [16, 16, 19, 15, 16, 15, 34, 57],
    trips,
    meters=(3, 4),
    status=(2,),
)
places = [r[:7] + [membership.get(r[-1], "")] + r[7:] for r in directory[1:]]
headers = [
    "Label",
    "Room use",
    "Building",
    "Directory floor",
    "Before",
    "After",
    "Stop evidence",
    "Network",
    "Old peers",
    "New peers",
    "Added routes",
    "Record ID",
]
widths = [20, 40, 14, 20, 16, 16, 33, 16, 15, 16, 18, 34]


def show(name, h, note, rs):
    sheet(
        name,
        h,
        note,
        headers,
        widths,
        rs,
        frozen=2,
        numbers=(8, 9, 10),
        gains=(10,),
        status=(5,),
    )


show(
    "New connections",
    "170 entries joined the campus network",
    "Each entry can now reach the other seven buildings. The number of peers counts all other reachable entries, including those in the same building.",
    [p for p in places if p[4] != "Campus" and p[5] == "Campus"],
)
show(
    "Outstanding",
    "751 entries outside the campus network",
    "Local entries connect within a group. Isolated stops reach no other directory entry. No stop means a verified public approach was unavailable or restricted. This list includes spaces that may never be public.",
    sorted([p for p in places if p[5] != "Campus"], key=lambda p: (p[7] or "Z", p[0])),
)
sheet(
    "Groups",
    "Connected groups   /   Sorted by number of entries",
    "Building 10, floor 1.25 has two large local groups. Review doors 1501543 and 2170178 in the source model. Use the Network column in Outstanding to filter by group.",
    groups[0],
    [18, 15, 36, 38, 66],
    groups[1:],
    numbers=(1,),
)
show(
    "Directory",
    "All 1,606 directory entries",
    "Campus means the entry can reach another building. The stop is on the public side of a room entrance. A room label does not grant permission to enter. Use the record ID for joins.",
    places,
)
sheet(
    "Held walks",
    "17 proposed walks kept out of the network",
    "Failed checks describe the attempted variations. Clearance includes insufficient verified floor support for the full walking strip. The source node IDs identify where to review geometry and door ownership.",
    held[0],
    [30, 22, 22, 32, 47, 47, 72],
    held[1:],
    frozen=1,
)
sheet(
    "Walk checks",
    "137 source walks   /   120 accepted",
    "Only flat, eligible source walks are counted on this sheet. Seven same-hall joins and 18 room approaches are accounted for separately. The last check must pass for the path to be included.",
    [
        "Native cell",
        "Decision",
        "Metres",
        "Lift lobby",
        "Door or seam",
        "Seam checked",
        "Path tests",
        "Source edge",
    ],
    [30, 15, 15, 15, 19, 20, 57, 80],
    [[r[1], r[2], r[3] if r[2] == "Accepted" else "", *r[4:], r[0]] for r in walks[1:]],
    status=(1,),
    meters=(2,),
)
facts = [
    [
        "Original routes",
        tests["original"],
        "Matched the original atlas reachability matrix for every directory entry.",
    ],
    [
        "Extended routes",
        tests["extended"],
        "A → B and B → A count separately. Self-pairs are excluded.",
    ],
    [
        "Added routes",
        tests["newDirections"],
        "Previously unavailable origin and destination combinations.",
    ],
    [
        "Added between buildings",
        tests["inter"],
        "Subset of added routes with different directory buildings.",
    ],
    [
        "Lost routes",
        stats["lostDirections"],
        "No prior shortest distance increased in the same solver.",
    ],
    [
        "Pairs compared",
        tests["pairs"],
        "Python, the browser router and OpenIndoorMaps agree on reachability.",
    ],
    [
        "OpenIndoorMaps pathfinder tests",
        engine["pathfinderChecks"],
        "Walking routes and disconnected controls checked in the imported GeoJSON.",
    ],
    [
        "New destination tests",
        tests["additionalRouteChecks"],
        "Every new campus entry to one anchor in each building, both ways.",
    ],
    [
        "Original links",
        stats["originalDirectedArcs"] // 2,
        "Every direction had a matching reversed polyline.",
    ],
    [
        "Added source walks",
        stats["newWalks"],
        "Flat hallway or reviewed lift lobby approaches.",
    ],
    [
        "Added same-hall links",
        stats["sameHallSpans"],
        "Five direct links and two corners with checked strip support.",
    ],
    [
        "Added end branches",
        stats["newLeafPaths"],
        "Dead ends at existing doorways. No through-room shortcuts.",
    ],
    [
        "All links",
        engine["lines"],
        "Two-way links. The GeoJSON export is for the walking profile only.",
    ],
]
for category, num in Counter(r[6] for r in places if r[5] == "No stop").most_common():
    facts.append([category, num, "Entries excluded from the public routing graph."])
sheet(
    "Checks",
    "Scope and evidence   /   Walking only",
    "This is a separate candidate for testing. The source files and public map are unchanged. Verify real building access, hours and lift service before use. No step-free or emergency routing is certified.",
    ["Measure", "Count", "Interpretation"],
    [43, 19, 103],
    facts,
    numbers=(1,),
)
book.close()
