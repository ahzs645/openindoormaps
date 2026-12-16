"""Build the review workbook from the exact released CSV and test outputs."""

from pathlib import Path
from collections import Counter
import json, sys, csv
import xlsxwriter, openpyxl

base = Path(sys.argv[1])


def get(n):
    return json.loads((base / (n + ".json")).read_bytes())


def table(n):
    with (base / (n + ".csv")).open(encoding="utf-8-sig", newline="") as f:
        h, *rows = csv.reader(f)
    return h, rows


s = get("summary")
tests = get("router-tests")
engine = get("engine-tests")
assert s["candidateHash"] == engine["candidateHash"] == tests["candidateHash"]
out = base / "UNBC-Centreline-checks.xlsx"
wb = xlsxwriter.Workbook(out, {"strings_to_urls": False, "strings_to_formulas": False})


def fmt(**args):
    return wb.add_format(
        {
            "font_name": "Calibri",
            "font_color": "#173333",
            "font_size": 11,
            "valign": "vcenter",
            **args,
        }
    )


top = fmt(bold=True, bg_color="#113D36", font_color="white", font_size=17, indent=1)
band = fmt(bg_color="#D7EEE4", text_wrap=True, indent=1)
head = fmt(
    bg_color="#176651", font_color="white", bold=True, text_wrap=True, align="center"
)
point = fmt(bg_color="#D7F3EA", font_color="#0B6044", bold=True)
amber = fmt(bg_color="#FFF0D6", font_color="#894416", bold=True)
style = {}
for i, col in enumerate(("#FFFFFF", "#F2F7F5")):
    style[i, "t"] = fmt(bg_color=col, indent=1)
    for kind, pat in [("n", "#,##0"), ("m", "#,##0.000"), ("p", "0.0%")]:
        style[i, kind] = fmt(bg_color=col, num_format=pat, align="right", indent=1)
    style[i, "w"] = fmt(bg_color=col, indent=1, text_wrap=True)
    style[i, "b"] = fmt(bg_color=col, indent=1, bold=True)
sizes = {}


def sheet(name, title, note, widths, h, rows, kinds, freeze=1, summary=False):
    w = wb.add_worksheet(name)
    sizes[name] = (len(rows) + 3, len(h))
    w.hide_gridlines(2)
    w.set_zoom(90)
    w.set_landscape()
    w.set_paper(9)
    w.fit_to_pages(1, 0)
    w.repeat_rows(0, 2)
    w.freeze_panes(3, freeze)
    w.set_tab_color("#136C5A" if name != "Outstanding" else "#CC7B22")
    w.set_footer("&LUNBC   /   Indoor wayfinding review&R&P of &N")
    for j, width in enumerate(widths):
        w.set_column(j, j, width)
    w.merge_range(0, 0, 0, len(h) - 1, title, top)
    w.set_row(0, 38)
    w.merge_range(1, 0, 1, len(h) - 1, note, band)
    w.set_row(1, 38)
    w.write_row(2, 0, h, head)
    w.set_row(2, 32)
    if not summary:
        w.autofilter(2, 0, len(rows) + 2, len(h) - 1)
    for i, r in enumerate(rows):
        assert len(r) == len(h) == len(widths) == len(kinds)
        w.set_row(i + 3, 38 if summary else 22)
        for j, v in enumerate(r):
            k = kinds[j]
            if v is None:
                v = "—"
                k = "t"
            if k in "nmp":
                v = float(v)
            w.write(i + 3, j, v, style[i % 2, k])
    return w


h, d = table("directory")
fresh = [r for r in d if r[4] != "Campus" and r[5] == "Campus"]
rem = [r for r in d if r[5] != "Campus"]
assert (
    len(fresh) == s["after"] - s["before"] and len(rem) == s["directory"] - s["after"]
)
assert Counter(r[5] for r in d) == s["classification"]
fh, f = table("floors")
assert [sum(int(row[j]) for row in f) for j in range(2, 12)] == [
    s["directory"],
    s["before"],
    s["after"],
    len(fresh),
    s["newTotalStops"],
    s["adjustedLinks"],
    s["fixedDoorSides"],
    s["bendsBefore"],
    s["bendsAfter"],
    s["newDirections"],
]


def stat(key):
    return f"{s[key]:,}"


summary = [
    [
        "Campus connections",
        s["before"],
        s["after"],
        f"{len(fresh)} gains across eight buildings. See New access for the individual entries.",
    ],
    [
        "Hallway stops",
        sum(r[4] != "No stop" for r in d),
        s["newTotalStops"],
        "Includes campus, local and isolated stops. A stop represents the hallway approach to a destination.",
    ],
    [
        "Bends over 5°",
        s["bendsBefore"],
        s["bendsAfter"],
        f"{1-s['bendsAfter']/s['bendsBefore']:.1%} fewer across {stat('runs')} comparable through-runs. This measure excludes individual door spurs.",
    ],
    [
        "Ordered routes",
        s["originalDirections"],
        s["candidateDirections"],
        f"{stat('newDirections')} added, including {stat('newInterbuilding')} between buildings. Each direction counts separately.",
    ],
    [
        "Door sides",
        s["fixedDoorSides"],
        s["fixedDoorSides"],
        "Every existing door-side point retains its XYZ coordinates and all prior connections. New approaches are listed under Links.",
    ],
    [
        "Door crossings",
        s["fixedDoorCrossings"],
        s["fixedDoorCrossings"],
        "Every original crossing link and its geometry were preserved. The checks count graph elements, not unique physical doors.",
    ],
    [
        "Bidirectional links",
        s["originalLinks"],
        s["links"],
        "Eight gaps, two door approaches, two shared stations and three splits at intersections.",
    ],
    [
        "Local only",
        sum(r[4] == "Local" for r in d),
        s["classification"]["Local"],
        "At least one other entry can be reached within the same building.",
    ],
    [
        "Isolated",
        sum(r[4] == "Isolated" for r in d),
        s["classification"]["Isolated"],
        "The model has a stop with no route to another directory entry.",
    ],
    [
        "No stop",
        sum(r[4] == "No stop" for r in d),
        s["classification"]["No stop"],
        "No cleared stop. See Outstanding for each reason, including restricted access.",
    ],
    [
        "Entries outside campus network",
        s["directory"] - s["before"],
        len(rem),
        "Local, isolated and missing stops combined. Physical access needs on-site verification.",
    ],
    [
        "Compared pairs",
        s["checkedPairs"],
        s["checkedPairs"],
        f"{stat('lost')} prior routes lost. OpenIndoorMaps also ran {engine['pathfinderChecks']:,} pathfinder checks, including expected failures.",
    ],
]
sheet(
    "Overview",
    "UNBC   /   Hallway network review",
    "Prince George campus    •    Eight buildings    •    1,606 directory entries    •    Model-based walking routes for review. Actual door access, lift service and step-free travel require on-site checks.",
    [35, 17, 17, 75],
    ["Measure", "Previous", "Revised", "Interpretation"],
    summary,
    "bnnw",
    0,
    True,
)
t = sheet(
    "Floors",
    "01    /    Floor-by-floor changes",
    "26 building and floor combinations have directory entries. Building 04 also has a physical section on level 1.25. New directions are counted by the starting entry. The floor follows the model elevation.",
    [13, 11, 14, 14, 14, 14, 14, 15, 13, 13, 13, 16],
    fh,
    f,
    "bt" + "n" * 10,
    2,
)
t.conditional_format(
    3, 5, len(f) + 2, 5, {"type": "cell", "criteria": ">", "value": 0, "format": point}
)
for title, name, note, rows in [
    (
        "02    /    Newly connected entries",
        "New access",
        "74 in Building 10, 10 in Building 08, seven in Building 03 and two in Building 06. Peers count reachable directory entries, excluding the selected entry.",
        fresh,
    ),
    (
        "03    /    Remaining gaps",
        "Outstanding",
        "Filter Current and Endpoint to separate unverified entrances, restricted areas, isolated stops and local networks. A missing route does not establish a physical barrier.",
        rem,
    ),
    (
        "04    /    Entire directory",
        "Directory",
        "Campus means at least one destination in another building is reachable. Use Record ID to distinguish repeated labels. Peer counts exclude the entry itself.",
        d,
    ),
]:
    w = sheet(
        name,
        title,
        note,
        [18, 46, 13, 11, 14, 14, 33, 14, 14, 30],
        h,
        rows,
        "bttttttnnt",
        1,
    )
    for val, form in [("Campus", point), ("No stop", amber)]:
        w.conditional_format(
            3,
            5,
            len(rows) + 2,
            5,
            {
                "type": "cell",
                "criteria": "==",
                "value": '"' + val + '"',
                "format": form,
            },
        )
h, r = table("doors")
assert len(r) == s["fixedDoorSides"] and all(
    int(a[4]) <= int(a[5]) and a[6:] == ["Fixed", "Preserved"] for a in r
)
sheet(
    "Door audit",
    "05    /    Existing door-side points",
    "Each row identifies one graph point at a door. The two sides of a door can have separate rows. Reachable entries include all stops in the connected component.",
    [14, 12, 39, 13, 20, 20, 17, 19],
    h,
    sorted(r, key=lambda a: (a[0], float(a[1]), a[2])),
    "ttbnnntt",
    2,
)
h, r = table("new-links")
sheet(
    "Links",
    "06    /    New network connections",
    "A zero-length link joins two guides at the same doorway. Slab seam identifies a connection supported by the native slab join. The length shown is the entire new path, measured in metres.",
    [12, 22, 14, 12, 41, 14, 13, 13],
    h,
    r,
    "nbtttmnn",
)
rows = [
    [
        t["from"],
        t["to"],
        t["before"],
        t["distance"],
        (t["distance"] - t["before"]) if t["before"] is not None else None,
        (
            "No route"
            if t["distance"] is None
            else "New route" if t["before"] is None else "Preserved"
        ),
    ]
    for t in tests["reports"]
]
sheet(
    "Test trips",
    "07    /    Measured walking routes",
    f"Distances in metres include transfers. A dash means no route or comparison. Among existing routes, {stat('longerByOver10cm')} grew by over 10 cm. The largest increase was {s['largestIncreaseMetres']:.2f} m.",
    [21, 21, 19, 19, 19, 24],
    ["From", "To", "Previous (m)", "Revised (m)", "Change (m)", "Result"],
    rows,
    "btmmmt",
    2,
)
h, r = table("junctions")
assert len(r) == s["reusedWalks"] and len({v[2] for v in r}) == s["sharedJunctions"]
sheet(
    "Junctions",
    "08    /    Shared junctions",
    f"{s['reusedWalks']} walks now use {s['sharedJunctions']} existing junctions to avoid doubling back. Each pair of walks shares the same verified segment within one public hall.",
    [15, 16, 14, 16, 15, 14, 14, 22, 17],
    h,
    r,
    "nnnnntttm",
    2,
)
wb.close()
check = openpyxl.load_workbook(out, read_only=True, data_only=True)
assert {w.title: (w.max_row, w.max_column) for w in check} == sizes
assert (
    check["Floors"]["A4"].value == "03" and check["Overview"]["C4"].value == s["after"]
)
print("PASS", sizes)
check.close()
