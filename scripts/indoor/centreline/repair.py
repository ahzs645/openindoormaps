"""Rebuild missing flat connections from existing approved public anchors.
Doors remain fixed. No inferred wall openings or changes to a master file."""

from gaps import *
from proof import *


def candidates(p, b, c, node):
    pp = tuple(p)
    if dist(p, b) < 0.03:
        return
    n = doors.get(node.rsplit(":", 1)[0], [None, None, None])[2]
    opts = [(p, b)]
    if n:
        for side in (-1, 1):
            u = [side * t for t in n]
            t = dot(vec(p, b), u)
            if t <= 0:
                continue
            for length in [t, 1.4, 2.0, 2.6, 3.0, 4.0, 5.0, 7.0, 9.0]:
                a = along(p, u, length)
                if dist(a, b) < 0.05 or dot(unit(p, a), unit(a, b)) < -0.14:
                    continue
                opts.append((p, a, b))
    for x, y in [(p[0], b[1]), (b[0], p[1])]:
        opts.append((p, (x, y, p[2]), b))
    ends = (node,) if (c, node) in caps else ()

    def weight(ps):
        return sum(dist(a, b) for a, b in zip(ps, ps[1:])) + 1.7 * (len(ps) - 2)

    for path in sorted(set(opts), key=weight):
        if any(not corner(c, a) for a in path[1:-1]):
            continue
        if all(
            strip(c, x, y, ends if i == 0 else ())
            for i, (x, y) in enumerate(zip(path, path[1:]))
        ):
            yield weight(path), path


def options():
    ix = anchors()
    vs = {t: i for i, t in terminals.items()}
    requests = set()
    for e in read(prior / "checked.json")["results"]:
        if "points" in e:
            continue
        for node in (e["from"], e["to"]):
            if node in vs and node.startswith("door:") and e["id"] in eligible:
                requests.add((node, e["cell"], vs[node], None))
    for number, key, c, k, room, door, p in load("missing"):
        if (
            k in vs
            or door not in doors
            or doors[door][4] != "connected"
            or not doors[door][5]
        ):
            continue
        requests.add((k, c, -1, key))
    for node, c, u, leaf in sorted(requests):
        k = nodes[node]["roomKey"]
        if not records[k]["ok"] or k not in faces[c][1]:
            continue
        p = tuple(nodes[node]["pointFeet"])
        if u >= 0 and (pos[u] != p or counts[comp[u]] == 0):
            continue
        targets = [
            v
            for v in ix[c, k]
            if counts[comp[v]]
            and (u < 0 or comp[u] != comp[v])
            and dist(p, pos[v]) < 65
        ]
        rows = []
        for v in sorted(targets, key=lambda t: dist(p, pos[t]))[:18]:
            for j, (cost, path) in enumerate(candidates(p, pos[v], c, node)):
                if j > 2:
                    break
                rows.append((cost, u, v, c, node, leaf, path))
        yield from sorted(rows)[:9]


if __name__ == "__main__":
    opts = list(options())
    tasks = {}
    info = []
    for cost, u, v, c, node, leaf, path in opts:
        q = []
        for i, (x, y) in enumerate(zip(path, path[1:])):
            tag = (node,) if i == 0 and (c, node) in caps else ()
            checks = [trial(c, x, y, tag), trial(c, x, y, (), "gap")]
            q.append([tasks.setdefault(t, len(tasks)) for t in checks])
        for x in path[1:-1]:
            q.append([tasks.setdefault(sq(c, x), len(tasks))])
        info.append(q)
    status = proof(list(tasks))
    valid = []
    for row, q in zip(opts, info):
        cost, u, v, c, node, leaf, path = row
        checks = [[status[j] for j in line] for line in q]
        # A room approach may use its own exact finite doorway half. Every
        # inter-component link needs the independent clearance check as well.
        if all(
            s[0] == "pass" and (leaf and i == 0 or all(t == "pass" for t in s))
            for i, s in enumerate(checks)
        ):
            valid.append(row)
        print(node, v, round(cost, 2), checks)
    print("accepted", Counter(row[4] for row in valid))
    out("repairs.json", valid)
    out(
        "inspection.json",
        [[r, [[status[j] for j in line] for line in qs]] for r, qs in zip(opts, info)],
    )
