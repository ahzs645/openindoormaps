"""Native stair elevations for the eleven measured UNBC stair placements.

This geometry lookup neither enables an edge nor changes access. Apply route
options separately. A reverse journey reverses the completed XYZ sequence.
"""

from functools import lru_cache
from hashlib import sha256
import json
import math
from pathlib import Path

# Exact archived XYZ stations, Revit and IFC identities, verified terminal
# approach witnesses and hashes. No model files are needed at runtime.
DATA_SHA256 = "147e6af7dd81f4cff1afbd30e2b419b712caadadf0fe5448abb193ccb31e999e"
DATA_PATH = Path(__file__).with_suffix(".json")
CHANGES = (55, 56, 57, 58, 60, 61, 63, 64, 65, 68, 72)
METRES_PER_FOOT = 0.3048


@lru_cache(maxsize=1)
def _evidence():
    raw = DATA_PATH.read_bytes()
    if sha256(raw).hexdigest() != DATA_SHA256:
        raise ValueError("Stair data differs from the reviewed native XYZ traces")
    data = json.loads(raw)
    if sorted(map(int, data["flights"])) != list(CHANGES):
        raise ValueError("Unexpected set of measured stair transfers")
    return data


def _close(a, b, limit=1e-10):
    return math.isclose(a, b, abs_tol=limit, rel_tol=0)


def heights(graph, change_index: int) -> list[float]:
    """Return absolute native Z in feet, in graph order [a, *edge.via, b].

    change_index indexes graph['t'], not graph['e'] or a native stair ID.
    Unknown transfers and changed geometry fail with ValueError. No fallback
    to a linear interpolation or to a second occurrence of the same stair.
    """
    if type(change_index) is not int or change_index not in CHANGES:
        raise ValueError(f"No measured stair trace for transfer {change_index!r}")
    f = _evidence()["flights"][str(change_index)]

    def require(ok, label):
        if not ok:
            raise ValueError(
                f"Stair transfer {change_index}, edge {f['edge']}: {label}"
            )

    try:
        require(
            graph["version"] == 1 and "Local feet with chart Y down" in graph["unit"],
            "unexpected coordinate system",
        )
        t = graph["t"][change_index]
        e = graph["e"][f["edge"]]
        require(
            t["edge"] == f["edge"] and e["change"] == change_index,
            "wrong transfer or edge",
        )
        require(t["k"] == e["k"] == "stairs", "expected stairs")
        require(
            t["id"] == f["key"]
            and t.get("nativeId", str(f["native"])) == str(f["native"]),
            "different source assembly",
        )
        a, b = f["ends"]
        require(
            t["a"] == e["a"] == a["vertex"] and t["b"] == e["b"] == b["vertex"],
            "different landing vertices",
        )
        v = graph["v"]
        va, vb = v[e["a"]], v[e["b"]]
        xyz = f["xyz"]
        xy = [va[:2], *e["via"], vb[:2]]
        require(len(xy) == len(xyz), "wrong number of waypoints")
        raw = json.dumps(xy, separators=(",", ":"), allow_nan=False).encode()
        require(sha256(raw).hexdigest() == f["xySha256"], "path XY or order changed")
        # The upper station of 06 differs by 1.27e-11 ft between archives.
        # Keep graph XY exactly, and retain every source elevation verbatim.
        require(
            all(math.dist(q, p[:2]) <= 1e-9 for q, p in zip(xy, xyz)),
            "waypoint misses the archived tread",
        )
        z = [p[2] for p in xyz]
        for vertex, end, station in ((va, a, z[0]), (vb, b, z[-1])):
            require(
                vertex[2] == end["level"]
                and _close(graph["levels"][vertex[2]], station * METRES_PER_FOOT),
                "incorrect physical landing plane",
            )
        delta = (z[-1] - z[0]) * METRES_PER_FOOT
        require(
            _close(t["up"], delta) and _close(e["rise"], delta),
            "signed rise disagrees with stair",
        )
        # Horizontal turning spans and the two flat upper approaches in 05
        # must retain repeated Z. Counting stations would overcount risers.
        dz = [q - p for p, q in zip(z, z[1:])]
        require(
            min(dz) >= 0
            and sum(h > 0 for h in dz) == e["risers"] == t["steps"] == f["risers"],
            "riser count disagrees with stair",
        )
        trace = [(*p, h) for p, h in zip(xy, z)]
        length = (
            math.fsum(math.dist(p, q) for p, q in zip(trace, trace[1:]))
            * METRES_PER_FOOT
        )
        require(_close(e["m"], length, 5.1e-9), "3D length disagrees with graph")
        return z
    except (KeyError, IndexError, TypeError, OverflowError) as err:
        raise ValueError(
            f"Incomplete or malformed stair transfer {change_index}"
        ) from err
