"""Vector field sheets for the unresolved records. Never draw conjectural connectors."""

import sys, json, math, csv
from pathlib import Path
from collections import Counter, defaultdict
import networkx as nx
from shapely.geometry import Polygon
from reportlab.pdfgen.canvas import Canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import simpleSplit
import fitz

root = Path(sys.argv[1])
for style, f in [("R", "Regular"), ("B", "Bold"), ("S", "Semibold")]:
    pdfmetrics.registerFont(
        TTFont(style, "/usr/share/fonts/truetype/open-sans/OpenSans-" + f + ".ttf")
    )
z = json.loads((root / "display.json").read_bytes())
D = z["places"]
V = z["coords"]
indices = {p[9]: i for i, p in enumerate(D)}
queue = defaultdict(list)
with (root / "outstanding.csv").open(encoding="utf-8-sig") as fh:
    for row in csv.DictReader(fh):
        i = indices[row["Record ID"]]
        assert D[i][11] != "Campus"
        queue[row["Building"]].append(i)
assert sum(map(len, queue.values())) == 116
levels = defaultdict(list)
shape = {}
native = {}
for f, i, h, rings in z["rooms"]:
    poly = Polygon(rings[0], rings[1:])
    item = (i, h, rings, poly.bounds, poly.representative_point().coords[0])
    levels[f].append(item)
    if i >= 0:
        shape[i] = item
        native[i] = f
G = nx.Graph()
for a, b, *_ in z["links"][: z["cut"]]:
    G.add_edge(a, b)
main = nx.node_connected_component(G, next(p[5] for p in D if p[0] == "03-014"))
lines = defaultdict(list)


def bounds(q):
    return (
        min(x for x, y in q),
        min(y for x, y in q),
        max(x for x, y in q),
        max(y for x, y in q),
    )


for j, (a, b, t, _, m, pts, *rest) in enumerate(z["links"][: z["cut"]]):
    if j in z["hidden"] or V[a][2] != V[b][2]:
        continue
    points = [V[a][:2], *pts, V[b][:2]]
    lines[V[a][2]].append((a in main, points, bounds(points)))
file = root / "UNBC-Field-checks.pdf"
cv = Canvas(str(file), pagesize=(612, 792), pageCompression=1, invariant=1)
cv.setAuthor("UNBC project review")
cv.setTitle("Prince George   /   Missing campus connections")
dark = "#123B35"
teal = "#007565"
muted = "#44615B"
pale = "#EEF4F0"
ink = "#193730"
warm = "#9A481B"
grey = "#74837F"


def box(x, y, w, h, c):
    cv.setFillColor(HexColor(c))
    cv.rect(x, y, w, h, fill=1, stroke=0)


def label(x, y, t, size=10, style="R", color=ink, align="left", limit=1000):
    t = str(t)
    if pdfmetrics.stringWidth(t, style, size) > limit:
        size = min(size, size * limit / pdfmetrics.stringWidth(t, style, size))
    assert size >= 5, (size, t)
    cv.setFillColor(HexColor(color))
    cv.setFont(style, size)
    {
        "left": cv.drawString,
        "right": cv.drawRightString,
        "middle": cv.drawCentredString,
    }[align](x, y, t)


def rule(x, y, x1, y1, c="#CDDDD7", w=0.65):
    cv.setStrokeColor(HexColor(c))
    cv.setLineWidth(w)
    cv.line(x, y, x1, y1)


def text(x, y, t, width, size=9, leading=12, color=ink, style="R"):
    a = simpleSplit(t, style, size, width)
    for j, line in enumerate(a):
        label(x, y - leading * j, line, size, style, color)
    return len(a)


def header(section, page):
    box(0, 756, 612, 36, dark)
    label(28, 770, "UNBC    /    PRINCE GEORGE", 9, "B", "#FFFFFF")
    label(584, 770, section, 8.5, "S", "#E2F0E7", "right")
    rule(28, 31, 584, 31)
    label(
        28,
        16,
        "Model review only    /    Respect posted access restrictions",
        8,
        "S",
        muted,
    )
    label(584, 16, f"{page:02}   /   23", 8.5, "B", dark, "right")


def overlap(a, b):
    return a[0] <= b[2] and b[0] <= a[2] and a[1] <= b[3] and b[1] <= a[3]


def detail(i, x, y, w, h):
    p = D[i]
    f = native[i]
    _, _, _, bb, _ = shape[i]
    l, t, r, b = bb
    mx = (l + r) / 2
    my = (t + b) / 2
    scale = min(w / max(65, r - l + 18), h / max(30, b - t + 12))

    def pt(a, b):
        return (x + w / 2 + (a - mx) * scale, y + h / 2 - (b - my) * scale)

    viewport = (
        mx - w / scale / 2,
        my - h / scale / 2,
        mx + w / scale / 2,
        my + h / scale / 2,
    )
    assert any(j == i for j, *rest in levels[f])
    cv.saveState()
    mask = cv.beginPath()
    mask.rect(x, y, w, h)
    cv.clipPath(mask, stroke=0)
    box(x, y, w, h, "#F1F4F0")
    labels = []
    for j, hall, rings, ext, rep in sorted(
        levels[f], key=lambda item: (item[0] == i, -item[1])
    ):
        if not overlap(viewport, ext):
            continue
        path = cv.beginPath()
        for ring in rings:
            path.moveTo(*pt(*ring[0]))
            for a in ring[1:]:
                path.lineTo(*pt(*a))
            path.close()
        cv.setFillColor(
            HexColor("#FFE0A6" if j == i else "#FCFCF8" if hall else "#DEE8E2")
        )
        cv.setStrokeColor(HexColor("#AF6027" if j == i else "#B6C9C0"))
        cv.setLineWidth(1.05 if j == i else 0.5)
        cv.drawPath(path, fill=1, stroke=1, fillMode=0)
        if j >= 0 and j != i and len(D[j][0]) <= 10:
            a, b = pt(*rep)
            if (ext[2] - ext[0]) * scale > 23 and (ext[3] - ext[1]) * scale > 10:
                labels.append((a, b, D[j][0]))
    for live, pts, ext in lines[f]:
        if not overlap(viewport, ext):
            continue
        path = cv.beginPath()
        path.moveTo(*pt(*pts[0]))
        for a in pts[1:]:
            path.lineTo(*pt(*a))
        cv.setStrokeColor(HexColor(teal if live else grey))
        cv.setDash([] if live else [2, 2])
        cv.setLineWidth(1.35 if live else 1.05)
        cv.setLineCap(1)
        cv.setLineJoin(1)
        cv.drawPath(path, fill=0, stroke=1)
    cv.setDash([])
    length = 2 if scale > 2 else 5
    dx = length / 0.3048 * scale
    occupied = [(x, y, x + dx + 28, y + 13)]
    for a, b, number in labels:
        half = pdfmetrics.stringWidth(number, "S", 6.4) / 2
        q = (a - half - 2, b - 5, a + half + 2, b + 5)
        if (
            q[0] < x + 1
            or q[1] < y + 2
            or q[2] > x + w - 1
            or q[3] > y + h - 2
            or any(overlap(q, z) for z in occupied)
        ):
            continue
        occupied.append(q)
        label(a, b - 2, number, 6.4, "S", muted, "middle")
    box(x, y, dx + 28, 12, "#FFFFFF")
    rule(x + 4, y + 5, x + 4 + dx, y + 5, dark, 1.4)
    label(x + 8 + dx, y + 3, str(length) + " m", 6.6, "S", dark)
    cv.restoreState()


actions = {
    "No verified entrance": "Locate the door or open entrance. Record the adjoining space and the landing on each side.",
    "Missing stair access": "Identify the safe approach, landing and connected level. Check the source before adding a flight.",
    "Disabled stair": "Keep the flight excluded. Check the landing and rise against the stair record.",
    "Local network only": "Find a permitted exit from the local section. Record the space on each side of the exit.",
    "Detached arrival": "Check how the saved arrival reaches a corridor. Record the door and adjoining space.",
    "Staff restriction": "Keep restricted. Refer any change in access to the person responsible for the space.",
    "Failed circulation check": "Verify the walking surface at the original connection. The model rejected this crossing.",
    "Opening in floor": "Check the floor opening and landing at the original doorway. Keep the crossing excluded.",
}
pages = []
starts = {}
for b, items in sorted(queue.items()):
    items.sort(key=lambda j: (float(D[j][3]), D[j][0]))
    starts[b] = len(pages) + 2
    for a in range(0, len(items), 6):
        pages.append((b, a, items[a : a + 6]))
assert len(pages) == 22
cv.bookmarkPage("front")
cv.addOutlineEntry("Review index", "front")
header("HALLWAY NETWORK    /    FIELD SHEETS", 1)
label(28, 708, "Missing campus connections", 24, "B", dark)
text(
    28,
    681,
    "116 directory records still lack a route to the campus network. Each plan highlights the recorded space and the nearby hallway lines. Use these sheets with the Outstanding tab in the review workbook.",
    548,
    11,
    16,
    muted,
)
box(28, 576, 556, 56, pale)
for x, val, name in [
    (41, 57, "Unverified entrance"),
    (191, 19, "Stair issues"),
    (310, 27, "Local or detached"),
    (463, 13, "Other holds"),
]:
    label(x, 604, val, 16, "B", dark)
    label(x, 588, name, 8.6, "S", muted)
label(28, 548, "Find a building", 13, "B", dark)
for x, t in [
    (35, "Building"),
    (148, "Floors to check"),
    (399, "Records"),
    (515, "Pages"),
]:
    label(x, 523, t, 9, "B", muted)
for j, (b, ids) in enumerate(sorted(queue.items())):
    y = 498 - j * 28
    last = starts[b] + math.ceil(len(ids) / 6) - 1
    rule(28, y - 9, 584, y - 9)
    label(35, y, b, 10.5, "B", teal)
    label(148, y, "   /   ".join(sorted({D[i][3] for i in ids}, key=float)), 10, "S")
    label(399, y, len(ids), 10, "B")
    label(
        515,
        y,
        str(starts[b]) + ((" – " + str(last)) if last > starts[b] else ""),
        10,
        "B",
        teal,
    )
    cv.linkRect("", "b" + b, (28, y - 8, 584, y + 16), relative=0, thickness=0)
label(28, 261, "How to use the plans", 13, "B", dark)
for j, (heading, desc) in enumerate(
    [
        (
            "Match the record",
            "Use the building, floor and room code. Plan levels follow the model elevation. Search the map using the eight characters beside the room name, also shown at the end of its workbook ID.",
        ),
        (
            "Read the lines",
            "Amber marks the target. Teal shows the direct campus network. Dashed grey lines are local hallway sections. Optional room crossings are hidden.",
        ),
        (
            "Record evidence",
            "Add the finding and a source reference in the workbook. A line near a room does not prove an entrance. Keep disabled and staff-only connections closed.",
        ),
    ]
):
    y = 229 - 58 * j
    label(29, y, heading, 10, "B", dark)
    text(162, y, desc, 409, 9.4, 13, muted)
text(
    28,
    56,
    "The other 13 holds cover ten staff restrictions, two failed circulation checks and one floor opening.",
    550,
    8.8,
    11,
    muted,
)
cv.showPage()
seen = set()
for page, (building, start, items) in enumerate(pages, 2):
    if not start:
        cv.bookmarkPage("b" + building)
        cv.addOutlineEntry("Building " + building, "b" + building)
    header("MISSING CONNECTIONS    /    BUILDING " + building, page)
    label(28, 726, "Building " + building, 16, "B", dark)
    label(
        584,
        727,
        f"{start+1}–{start+len(items)} of {len(queue[building])}   /   Back to index",
        9,
        "S",
        teal,
        "right",
    )
    cv.linkRect("", "front", (444, 720, 584, 744), relative=0, thickness=0)
    box(28, 701, 10, 8, "#FFE0A6")
    label(44, 701, "Target space", 8, "S", muted)
    rule(133, 705, 149, 705, teal, 1.6)
    label(155, 701, "Campus hallways", 8, "S", muted)
    cv.setDash([2, 2])
    rule(267, 705, 285, 705, grey, 1.1)
    cv.setDash([])
    label(291, 701, "Local section", 8, "S", muted)
    label(584, 701, "Room crossings hidden", 8, "S", muted, "right")
    for j, i in enumerate(items):
        x = 28 + 285 * (j % 2)
        top = 684 - 217 * (j // 2)
        p = D[i]
        seen.add(p[9])
        rule(x, top, x + 271, top)
        label(x, top - 17, p[0], 11.4, "B", dark)
        label(
            x + 271,
            top - 17,
            (
                "Floor " + p[3]
                if native[i] == p[3]
                else "Directory " + p[3] + "   /   Plan " + native[i]
            ),
            9,
            "B",
            teal,
            "right",
        )
        label(x, top - 31, p[1], 8.6, "S", muted, limit=192)
        label(x + 271, top - 31, p[9][-8:], 7.8, "R", muted, "right")
        detail(i, x, top - 148, 271, 110)
        label(x, top - 163, p[14], 9.3, "B", warm)
        assert text(x, top - 176, actions[p[14]], 270, 8.5, 11, muted) <= 3
    cv.showPage()
cv.save()
pdf = fitz.open(file)
assert len(pdf) == 23 and len(seen) == 116
for page, (_, _, items) in enumerate(pages, 1):
    t = pdf[page].get_text()
    for i in items:
        assert D[i][0] in t and D[i][9][-8:] in t
assert len(pdf[0].get_links()) == 8
print(
    "PASS",
    len(pdf),
    "pages",
    len(seen),
    "unique records",
    len(set(k[-8:] for k in seen)),
    "distinct short identifiers",
)
