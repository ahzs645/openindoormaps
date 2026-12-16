"""Check native elevations, terminal joins and optional source archives."""

from pathlib import Path
import argparse
import csv
from hashlib import sha256
import json
import math
import campus_stair_heights as native


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def check_sources(db, trial=None, transfers=None):
    """Compare exact source bytes and all retained anchor triples."""
    result = {}
    for directory, key in ((trial, "archiveSha256"), (transfers, "nativeSha256")):
        if not directory:
            continue
        for name, signature in db[key].items():
            path = directory / name
            require(
                sha256(path.read_bytes()).hexdigest() == signature,
                f"Unexpected source bytes for {name}",
            )
        result[key] = db[key]
    if trial:
        rows = json.loads((trial / "flights.json").read_bytes())
        for index, f in db["flights"].items():
            src = rows[str(f["edge"])]
            require(
                src["file"] == f["source"]
                and src["sha256"] == db["nativeSha256"][f["source"]]
                and src["record"] == int(index)
                and src["source_xyz_feet_y_down"] == f["xyz"],
                f"Archived trace differs at {index}",
            )
    if transfers:
        for index, f in db["flights"].items():
            source = json.loads((transfers / f["source"]).read_bytes())
            records = source if isinstance(source, list) else [source]
            (case,) = [
                q
                for i in records
                for q in i.get("flights", [i])
                if q["ifcAssembly"] == f["ifc"]
            ]
            require(
                case["treadPointsXYZFeetYDown"] == f["xyz"]
                and case["risers"] == f["risers"]
                and case["ifcRuns"] == f["ifcRuns"]
                and (case.get("runs") or [case["run"]]) == f["runs"]
                and (case.get("assembly") or case.get("element")) == f["native"],
                f"Native trace differs at {index}",
            )
    return result


def check_join(g, end):
    n = end["vertex"]
    doors = []
    for i in end["walk"]:
        e = g["e"][i]
        require(
            e["k"] in ("walk", "door")
            and not any(
                e.get(k)
                for k in ("change", "need", "staff", "within", "permission", "sillMm")
            )
            and n in (e["a"], e["b"]),
            f"Interrupted landing walk at {i}",
        )
        n = e["b"] if e["a"] == n else e["a"]
        require(g["v"][n][2] == end["level"], f"Landing walk changes level at {i}")
        if e.get("door"):
            doors.append(e["door"])
    require(
        n == end["join"] and doors == end["doors"],
        f"Wrong landing or door at {end['vertex']}",
    )


def audit(g, db):
    flights = []
    trace = []
    selected = {i for i, t in enumerate(g["t"]) if t.get("checked") is True}
    flagged = {i for i, e in enumerate(g["e"]) if e.get("checked") is True}
    all_walks = {
        i for f in db["flights"].values() for end in f["ends"] for i in end["walk"]
    }
    extra = {i for i in all_walks if "option" in g["e"][i]}
    require(len(extra) == 27 and len(all_walks) == 61, "Unexpected approach coverage")
    if (
        selected
        or flagged
        or any("nativeId" in q for q in g["t"] if q["k"] == "stairs")
    ):
        require(
            selected == set(native.CHANGES)
            and flagged == extra | {f["edge"] for f in db["flights"].values()},
            "Measured stair coverage changed",
        )
    for j in native.CHANGES:
        t = g["t"][j]
        f = db["flights"][str(j)]
        e = g["e"][f["edge"]]
        require(
            e["option"] == t["option"] and e["option"] is not None,
            "Expected an opt-in stair",
        )
        for end in f["ends"]:
            check_join(g, end)
        z = native.heights(g, j)
        xy = [g["v"][e["a"]][:2], *e["via"], g["v"][e["b"]][:2]]
        pts = [(*p, h) for p, h in zip(xy, z)]
        rises = [(b - a) * 304.8 for a, b in zip(z, z[1:])]
        flats = [i for i, mm in enumerate(rises) if mm == 0]
        up = math.fsum(rises) / 1000
        down = math.fsum(b - a for a, b in zip(z[::-1], z[-2::-1])) * 0.3048
        require(
            abs(up + down) < 1e-10 and abs(up - e["rise"]) < 1e-10, "Wrong signed rise"
        )
        path = math.fsum(math.dist(a, b) for a, b in zip(pts, pts[1:])) * 0.3048
        error = max(math.dist(a, b) for a, b in zip(pts, f["xyz"]))
        for k, (x, y, h) in enumerate(pts):
            name = (
                "lower"
                if k == 0
                else (
                    "upper"
                    if k == len(z) - 1
                    else "flat" if rises[k - 1] == 0 else "step"
                )
            )
            trace.append(
                [
                    j,
                    f["edge"],
                    f["native"],
                    f["ifc"],
                    k,
                    name,
                    x,
                    y,
                    h,
                    h * 0.3048,
                    0 if not k else rises[k - 1],
                    *f["xyz"][k],
                ]
            )
        flights.append(
            dict(
                change=j,
                edge=f["edge"],
                revit=f["native"],
                ifc=f["ifc"],
                source=f["source"],
                sourceSha256=db["nativeSha256"][f["source"]],
                endpoints=f["ends"],
                zFeet=z,
                ascentM=round(up, 10),
                descentM=round(down, 10),
                positiveRises=len(rises) - len(flats),
                flatSegmentStarts=flats,
                lengthM=path,
                lengthErrorM=abs(path - e["m"]),
                maxStationErrorFt=error,
            )
        )
    facts = dict(
        flights=len(flights),
        terminalLandings=2 * len(flights),
        anchors=len(trace),
        rises=sum(q["positiveRises"] for q in flights),
        flatSegments=sum(len(q["flatSegmentStarts"]) for q in flights),
        approachEdges=len(all_walks),
        gatedApproachEdges=len(extra),
        measuredTags=bool(selected),
    )
    require(
        (facts["anchors"], facts["rises"], facts["flatSegments"]) == (275, 252, 12),
        "Unexpected anchor counts",
    )
    return dict(totals=facts, flights=flights), trace


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--graph", required=True, type=Path)
    cli.add_argument("--out", required=True, type=Path)
    cli.add_argument(
        "--trial",
        type=Path,
        help="Optional archive with flights.json, flights.csv, approaches.csv and end-discs.csv",
    )
    cli.add_argument("--native", type=Path, help="Optional original transfer files")
    args = cli.parse_args()
    raw = args.graph.read_bytes()
    g = json.loads(raw)
    db = native._evidence()
    sources = check_sources(db, args.trial, args.native)
    result, trace = audit(g, db)
    result.update(
        graphSha256=sha256(raw).hexdigest(),
        evidenceSha256=native.DATA_SHA256,
        recheckedSources=sources,
    )
    args.out.mkdir(parents=True, exist_ok=True)
    with (args.out / "stair-anchors.csv").open("w", encoding="utf-8", newline="") as f:
        csv.writer(f).writerows(
            [
                [
                    "change",
                    "edge",
                    "revit",
                    "ifc",
                    "station",
                    "anchor",
                    "chart_x_ft",
                    "chart_y_down_ft",
                    "z_ft",
                    "z_m",
                    "incoming_rise_mm",
                    "source_x_ft",
                    "source_y_down_ft",
                    "source_z_ft",
                ],
                *trace,
            ]
        )
    (args.out / "stair-checks.json").write_text(
        json.dumps(result, indent=2) + "\n", encoding="utf-8"
    )
    print(result["graphSha256"], json.dumps(result["totals"]))


if __name__ == "__main__":
    main()
