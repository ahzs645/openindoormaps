"""Make a filtered directory and two practical on-site review lists."""

from pathlib import Path
from collections import Counter
import sys, csv, json, textwrap, hashlib
import xlsxwriter, openpyxl

root = Path(sys.argv[1])


def read(f):
    return json.loads((root / f).read_bytes())


def rows(f):
    with (root / (f + ".csv")).open(encoding="utf-8-sig") as fp:
        header, *items = csv.reader(fp)
    return header, items


s = read("summary.json")
js = read("browser-router-checks.json")
assert (
    js["html"]
    == hashlib.sha256((root / "UNBC-Navigator.html").read_bytes()).hexdigest()
)
headers, directory = rows("directory")
review = rows("review-658")[1]
openitems = rows("outstanding")[1]
gains = [q for q in review if q[7] == "New direct route"]
access = [q for q in review if q[7] == "Room access review"]
assert [len(z) for z in (directory, review, openitems, gains, access)] == [
    1606,
    658,
    116,
    79,
    463,
]
assert len(set(q[-1] for q in directory)) == 1606
assert Counter(q[8] for q in openitems) == s["breakdown"]
file = root / "UNBC-Connectivity-review.xlsx"
wb = xlsxwriter.Workbook(file, {"strings_to_formulas": False, "strings_to_urls": False})
wb.set_properties(
    {
        "title": "UNBC  /  Prince George  /  Hallway connectivity",
        "comments": "Offline model review",
    }
)
pine = "#113C36"
muted = "#35584F"
jade = "#08765E"
gold = "#98510E"
ink = "#1F3837"
light = "#EEF5F2"


def fmt(**spec):
    return wb.add_format(
        {
            "font_name": "Calibri",
            "font_size": 11,
            "font_color": ink,
            "valign": "vcenter",
            **spec,
        }
    )


banner = fmt(font_size=17, bold=True, bg_color=pine, font_color="white", indent=1)
sub = fmt(font_size=11, bg_color=light, font_color=muted, indent=1, text_wrap=True)
col = fmt(text_wrap=True, bold=True, bg_color="#246356", font_color="white", indent=1)
big = fmt(
    bg_color="#DEF3E8",
    font_size=18,
    bold=True,
    font_color=jade,
    align="center",
    num_format="#,##0",
)
flag = fmt(
    bg_color="#FFF0D8",
    font_size=18,
    bold=True,
    font_color=gold,
    align="center",
    num_format="#,##0",
)
link = fmt(bold=True, font_color=jade, underline=True, indent=1, bg_color=light)
status = {
    "New direct route": fmt(bg_color="#DDF5E9", font_color=jade, bold=True, indent=1),
    "Room access review": fmt(bg_color="#FFF1DC", font_color=gold, bold=True, indent=1),
    "Unresolved": fmt(bg_color="#FBE6DF", font_color="#9B3727", bold=True, indent=1),
}
styles = {}
for i, bg in enumerate(["#FFFFFF", "#F2F7F5"]):
    for k in "tbmnw":
        config = {"bg_color": bg, "indent": 1, "text_wrap": k in "wb", "bold": k == "b"}
        if k in "mn":
            config.update(
                num_format="#,##0" if k == "n" else "0.0000;[Red]-0.0000;0.0000",
                align="right",
            )
        styles[i, k] = fmt(**config)


def base(name, title, desc, count=6):
    sh = wb.add_worksheet(name)
    sh.hide_gridlines(2)
    sh.set_zoom(90)
    sh.set_tab_color(jade)
    sh.set_landscape()
    sh.set_paper(9)
    sh.fit_to_pages(1, 0)
    sh.repeat_rows(0, 2)
    sh.set_margins(0.25, 0.25, 0.55, 0.55)
    sh.set_footer("&LUNBC   /   Prince George   •   Model review&R&P   /   &N")
    sh.merge_range(0, 0, 0, count - 1, title, banner)
    sh.set_row(0, 36)
    sh.merge_range(1, 0, 1, count - 1, desc, sub)
    sh.set_row(1, 38)
    return sh


cover = base(
    "Overview",
    "UNBC    /    Prince George     •     Hallway network",
    "Routing checks for eight buildings and 26 floors with directory records. The plans span 29 building and level combinations. Eleven directory records have different plan elevations. Counts describe the model. Confirm physical access on site.",
    8,
)
cover.set_column(0, 7, 17)
cover.freeze_panes(2, 0)
for i, (n, t) in enumerate(
    [
        (1606, "Directory entries"),
        (s["direct"], "Direct campus stops"),
        (len(access), "Need access checks"),
        (len(openitems), "No campus route"),
    ]
):
    cover.merge_range(3, i * 2, 3, i * 2 + 1, n, big if i < 2 else flag)
    cover.merge_range(
        4, i * 2, 4, i * 2 + 1, t, fmt(align="center", bold=True, font_color=muted)
    )
cover.set_row(3, 36)
cover.set_row(4, 24)


def band(i, t):
    cover.merge_range(i, 0, i, 7, t, col)
    cover.set_row(i, 25)


def item(i, title, note, ref=None):
    cover.merge_range(i, 0, i, 1, title, link if ref else styles[i % 2, "b"])
    if ref:
        cover.write_url(i, 0, "internal:'" + ref + "'!A1", link, title)
    cover.merge_range(i, 2, i, 7, note, styles[i % 2, "w"])
    cover.set_row(i, 34)


band(6, "01     /     What changed for the 658 entries")
item(
    7,
    "Review 658",
    "All 658 original exceptions are listed by record ID. Some labels repeat. Campus means a route to the same network as Reception 03-014.",
    "Review 658",
)
item(
    8,
    "Direct gains",
    "79 additional entries connect without using another ordinary room. The 948 earlier campus destinations still connect. Some paths end at a doorway or landing.",
    "Direct gains",
)
item(
    9,
    "Access review",
    "463 more have conditional routes, for 1,490 in total. Turn on Allow room crossings to inspect them. Check the amber sections with the people responsible for each room.",
    "Access review",
)
item(
    10,
    "Outstanding",
    "116 remain outside the campus network. Building 07 accounts for 41. Filter by evidence, then record a field observation and its source in the final two columns.",
    "Outstanding",
)
item(
    11,
    "Floors",
    "Compare the two layers by building and floor. Local means at least two stops connect within a separate section. Isolated means no other directory stop in that section.",
    "Floors",
)
band(13, "02     /     Route and door checks")
item(
    14,
    "Route examples",
    "From 03-014 to 03-2068 the trip fell from 84.38 to 83.81 m. A 7 cm offset at the threshold above 03-2058 caused the kink. The checked straight run is 17.42 m.",
    "Examples",
)
item(
    15,
    "Door checks",
    "All 1,375 original door-side positions are unchanged. Each retains every previously reachable directory record. The 173 original door links are preserved.",
    "Door checks",
)
item(
    16,
    "Distance checks",
    "Shortest route compares three complete trips and keeps the shortest. Across 2,577,630 directional pairs no previous trip was lost or lengthened in this mode.",
    "Distance checks",
)
item(
    17,
    "Earlier lines",
    "On 130,500 trips the original path is shorter and may retain bends. Switch off Shortest route to see just the latest lines. These can add up to 4.14 m over the initial map.",
)
item(
    18,
    "Review priorities",
    "Count how many paths from Reception use each space. Confirming a space may help several routes. Some trips require multiple permissions.",
    "Review priorities",
)
item(
    19,
    "Directory",
    "The directory includes every key, its earlier and revised status, the saved source arrival when present and known exclusions. No stop means no usable network endpoint.",
    "Directory",
)
item(
    20,
    "Limits",
    "Only walking was modelled. No on-site, step-free or emergency routing certification. A path to a stair door or landing cannot establish that its flight is usable.",
)
cover.set_paper(8)
cover.fit_to_pages(1, 1)
checks = {}


def sheet(name, title, note, cols, data, widths, kinds, frozen=1, tint=None, span=None):
    assert len(cols) == len(widths) == len(kinds), (name, cols, kinds)
    if span is None:
        span = 1
        while sum(widths[:span]) < 120 and span < len(widths):
            span += 1
    sh = base(name, title, note, span)
    if tint:
        sh.set_tab_color(tint)
    sh.freeze_panes(3, frozen)
    for i, w in enumerate(widths):
        sh.set_column(i, i, w)
    sh.write_row(2, 0, cols, col)
    sh.set_row(2, 33)
    sh.autofilter(2, 0, 2 + len(data), len(cols) - 1)
    for offset, row in enumerate(data):
        assert len(row) == len(cols)
        h = 1
        for j, (q, k) in enumerate(zip(row, kinds)):
            f = status.get(q, styles[offset % 2, k])
            if q is None or q == "":
                sh.write_blank(3 + offset, j, None, f)
            elif k in "nm":
                sh.write_number(3 + offset, j, float(q), f)
            else:
                sh.write_string(3 + offset, j, str(q), f)
                if k in "wb":
                    h = max(
                        h, len(textwrap.wrap(str(q), max(4, int(widths[j] * 0.85) - 3)))
                    )
        sh.set_row(3 + offset, min(144, max(22, 15 * h + 8)))
    if sum(widths) > 220:
        sh.set_paper(8)
        sh.fit_to_pages(2, 0)
    checks[name] = (len(data), len(cols))


display = read("display.json")
plan_levels = {
    display["places"][j][9]: floor for floor, j, _, _ in display["rooms"] if j >= 0
}
assert (
    len(plan_levels) == 1606
    and sum(plan_levels[t[-1]] != t[3] for t in directory) == 11
)
page_num = 2
field_index = {}
for building in sorted({q[2] for q in openitems}):
    items = sorted(
        (q for q in openitems if q[2] == building), key=lambda q: (float(q[3]), q[0])
    )
    for j, item in enumerate(items):
        field_index[item[-1]] = page_num + j // 6
    page_num += (len(items) + 5) // 6
assert page_num == 24


def registry(name, caption, info, source, follow=False, shade=None):
    order = [0, 1, 2, 3, 7, 8, 9, 10, 4, 5, 6, 11, 12, 13, 14, 15]
    titles = [headers[i] for i in order]
    widths = [22, 27, 13, 10, 26, 29, 49, 38, 15, 14, 20, 14, 30, 48, 13, 46]
    kinds = "bwtttwwwtttnwwtt"
    block = [[q[i] for i in order] for q in source]
    titles[3] = "Directory floor"
    widths[3] = 15
    titles.insert(4, "Plan level")
    widths.insert(4, 13)
    kinds = kinds[:4] + "t" + kinds[4:]
    for row, q in zip(block, source):
        row.insert(4, plan_levels[q[-1]])
    if name == "Outstanding":
        titles.insert(5, "PDF page")
        widths.insert(5, 12)
        kinds = kinds[:5] + "n" + kinds[5:]
        for row, q in zip(block, source):
            row.insert(5, field_index[q[-1]])
    if follow:
        titles += ["Field finding", "Evidence or reference"]
        widths += [45, 34]
        kinds += "ww"
        for item in block:
            item += ["", ""]
    sheet(name, caption, info, titles, block, widths, kinds, 2, shade)


registry(
    "Outstanding",
    "116 entries without a campus route",
    "PDF page refers to the field sheets. Search the navigator with the last eight characters of the record ID. Plan levels follow the model elevation.",
    sorted(openitems, key=lambda q: (q[2], q[3], q[8], q[0])),
    True,
    "#AC493A",
)
registry(
    "Review 658",
    "Review of all earlier exceptions",
    "Filter Outcome to separate direct gains, conditional routes and unresolved records. Source portals counts eligible source doors or openings adjacent to the record.",
    review,
)
registry(
    "Direct gains",
    "79 new direct connections",
    "The path may end at the entrance, the recorded room arrival or a landing. Check the exact endpoint before relying on it.",
    gains,
)
registry(
    "Access review",
    "463 conditional connections",
    "The listed spaces are for routes from 03-014. Other origins can use different rooms. Check the selected trip in the map. A blank list still requires on-site review.",
    access,
    True,
    "#B47216",
)
# Count distinct records per named space. Do not infer independent gains.
usage = Counter(x for q in access for x in set(q[10].split(", ")) if x)
priority = [
    [k, n, ", ".join(q[0] for q in access if k in q[10].split(", ")), "", ""]
    for k, n in sorted(usage.items(), key=lambda i: (-i[1], i[0]))
]
sheet(
    "Review priorities",
    "Shared rooms to check first",
    "Each count covers distinct conditional destinations from 03-014. A trip can use multiple spaces. Counts overlap and do not measure public access. Labels are grouped as shown on the map.",
    ["Space", "Destinations", "Affected entries", "Permission review", "Evidence"],
    priority,
    [24, 18, 77, 31, 36],
    "bnwww",
    1,
    "#B47216",
)
f, ff = rows("floors")
sheet(
    "Floors",
    "Campus connectivity by building and floor",
    "With room access combines direct and conditional stops. The 1.25 transfer level of Building 04 has no directory records.",
    f,
    ff,
    [16, 13, 14, 16, 17, 19, 23, 17],
    "btnnnnnn",
    2,
)
ex = [
    [q[x] for x in ["a", "b", "previous", "direct", "shortest", "optional", "kind"]]
    for q in js["examples"]
]
sheet(
    "Examples",
    "Example trips in the offline navigator",
    "All distances are metres. Blank cells mean no route. The selected version uses Shortest route with room crossings enabled only when needed. Model denotes a conditional route.",
    [
        "From",
        "To",
        "Previous",
        "Revised",
        "Shortest",
        "With access",
        "Selected version",
    ],
    ex,
    [23, 24, 17, 17, 17, 17, 22],
    "bwmmmmt",
    2,
)
for filekey, name, title, note, widths, kinds in [
    (
        "distances",
        "Distance checks",
        "Where the earlier route changed most",
        "One trip per eligible origin, chosen by the largest previous change from the initial map. Both change columns use the initial map as baseline. Negative means shorter.",
        [23, 23, 15, 15, 15, 15, 21, 21, 35, 35],
        "bwmmmmm mtt".replace(" ", ""),
    ),
    (
        "doors",
        "Door checks",
        "1,375 original door sides",
        "The three entry counts show reachable directory records at each door. Preservation is tested by matching individual record IDs. XYZ describes the original source position.",
        [15, 13, 13, 36, 16, 16, 16, 18, 21],
        "btn tnnntt".replace(" ", ""),
    ),
    (
        "links",
        "Added links",
        "New connections and retained alternatives",
        "Codes 8 to 11 cover the aligned crossing, gap links, shortcuts and approaches. Codes 12 and 13 use source branches. Codes 14 to 16 require the optional layer.",
        [13, 13, 15, 13, 13, 13, 14, 81, 29],
        "nntnntmww",
    ),
]:
    cols, records = rows(filekey)
    sheet(name, title, note, cols, records, widths, kinds, 2)
registry(
    "Directory",
    "Full directory  /  1,606 records",
    "Saved arrival and Model group refer to the source. A measured door or existing connector can still serve an entry without a saved arrival.",
    directory,
)
wb.close()
test = openpyxl.load_workbook(file, read_only=True, data_only=True)
for name, (r, c) in checks.items():
    sh = test[name]
    assert (sh.max_row, sh.max_column) == (r + 3, c)
for name, src in [
    ("Review 658", review),
    ("Outstanding", openitems),
    ("Access review", access),
    ("Direct gains", gains),
    ("Directory", directory),
]:
    decoded = list(test[name].iter_rows(min_row=4, values_only=True))
    assert {row[17 if name == "Outstanding" else 16] for row in decoded} == {
        row[15] for row in src
    }
    assert all(
        row[2] in ["03", "04", "05", "06", "07", "08", "09", "10"] for row in decoded
    )
assert (
    max(q[7] for q in test["Distance checks"].iter_rows(min_row=4, values_only=True))
    <= 0
)
test.close()
print("PASS", file.name, checks, priority[:2])
