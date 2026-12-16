"""Find cases where a shorter walk already ends on a longer walk.
Both must use exactly the same guide segment from a shared vertex under
the same public owner. Split only to remove an actual routing detour."""

from splice import *
import networkx as nx


def candidates():
    parts = defaultdict(list)
    net = nx.Graph()
    for i, (u, v, k, e, o, m, _) in enumerate(links):
        ps = updated(i)
        d = sum(dist(t, q) for t, q in zip(ps, ps[1:])) if k == "walk" else m / 0.3048
        if not net.has_edge(u, v) or net[u][v]["weight"] > d:
            net.add_edge(u, v, weight=d)
        if cell[i] and o in (0, 1) and k == "walk" and len(ps) == 2:
            parts[u, ps[1], cell[i]].append((v, i))
            parts[v, ps[0], cell[i]].append((u, i))
    occupied = {
        r[side][1]
        for r in load("splices")
        for side in ("left", "right")
        if r[side] is not None
    }
    for i, (a, b, k, e, o, m, _) in enumerate(links):
        if not cell[i] or o not in (0, 1) or k != "walk" or i in occupied:
            continue
        c = cell[i]
        ps = updated(i)
        if len(ps) < 3 or a in terminals or b in terminals:
            continue
        hallway = owner(a)
        if (
            not hallway
            or owner(b) != hallway
            or hallway not in faces[c][1]
            or not records[hallway]["ok"]
        ):
            continue
        for x, y, line in [(a, b, ps), (b, a, ps[::-1])]:
            matches = parts[x, line[1], c]
            if len(set(v for v, j in matches)) != 1:
                continue
            u, j = min(matches)
            if (
                u in (x, y)
                or u in terminals
                or owner(u) != hallway
                or u in {w for p, q, *_ in plan["equal"] for w in [p, q]}
            ):
                continue
            p = pos[u]
            if (
                p in fixed
                or p not in geometries[i]
                or p not in geometries[j]
                or p not in guide
            ):
                continue
            if not all(t in guide and cid(t) == c for t in [pos[x], pos[y], p]):
                continue
            if geometries[i][1 if x == a else -2] != p:
                continue
            if line[1] != loc(p) or not corner(c, line[1]):
                continue
            length = sum(dist(r, s) for r, s in zip(line[1:], line[2:]))
            if length < 0.1:
                continue
            detour = nx.shortest_path_length(net, u, y, weight="weight") - length
            if detour < 0.025:
                continue
            yield (detour, i, u, j, x, y, c, hallway, line[:3])


if __name__ == "__main__":
    tasks = {}
    rows = []
    for choice in sorted(candidates(), reverse=True):
        d, i, u, j, x, y, c, h, ps = choice
        a, p, b = ps
        tests = [sq(c, p), trial(c, a, p), trial(c, p, b)]
        ids = [tasks.setdefault(t, len(tasks)) for t in tests]
        rows.append((choice, ids))
    status = proof(list(tasks))
    out("junction-tests.json", list(tasks))
    out("junction-tests.json.checked", load("last-receipt"))
    accepted = {}
    for (d, i, u, j, x, y, c, h, ps), ids in rows:
        if not all(status[t] == "pass" for t in ids):
            continue
        if i in accepted:
            continue
        accepted[i] = dict(
            index=i, vertex=u, via=j, common=x, other=y, cell=c, room=h, tests=ids
        )
    print(
        "qualifying junctions",
        len(rows),
        "used",
        len(accepted),
        "unique",
        len({v["vertex"] for v in accepted.values()}),
    )
    print("example", accepted.get(4811))
    out("junctions.json", list(accepted.values()))
