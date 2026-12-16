"""Treat alternating turns across a broad shared space as one run.

Try monotone paths across existing walk geometry. No new edges are made.
Every incident edge follows a moved junction. Both the primary pass and
this pass are subject to the same native strip and junction checks.
"""

from fit import *
import shutil


def sweep(s):
    before = s.there
    locked = set(s.joined) | {
        pos[t["v"]] for t in load("seam-checks") if not t["failures"]
    }
    refs = defaultdict(set)
    for i, chain in enumerate(allchains):
        for p in chain:
            refs[p].add(i)

    def bends(ps):
        return sum(
            dot(unit(a, b), unit(b, c)) < 0.996194698
            for a, b, c in zip(ps, ps[1:], ps[2:])
        )

    options = {}

    def walk(ps, length):
        p = ps[-1]
        a, b = before(ps[0]), before(p)
        if len(ps) > 2 and ps[0] < p and length >= 4 and length - dist(a, b) > 0.06:
            d = unit(a, b)
            mids = ps[1:-1]
            points = [before(t) for t in ps]
            ts = [dot(vec(a, q), d) for q in points]
            if all(v - u > 0.01 for u, v in zip(ts, ts[1:])):
                dev = [deviation(a, b, v) for v in points[1:-1]]
                if max(dev) <= min(length * 0.28, 6.4) and max(dev) > 0.02:
                    # Keep real corners. A lateral jog either returns to its
                    # original heading or accounts for a small share of a run.
                    if (
                        dot(unit(points[0], points[1]), unit(points[-2], points[-1]))
                        > 0.45
                        or len(ps) > 4
                        or len(ps) == 3
                        and len(adj[ps[1]]) >= 3
                        and not vertexIDs[ps[1]]
                    ):
                        moves = {t: along(a, d, u) for t, u in zip(mids, ts[1:-1])}
                        if all(
                            dist(t, q) <= (2.6 if vertexIDs[t] else 6.5)
                            for t, q in moves.items()
                        ):
                            gain = length - dist(a, b)
                            options[tuple(ps)] = (
                                gain + 0.12 * bends(points) + length * 0.01,
                                moves,
                            )
        if (
            p in locked
            or len(ps) >= 15
            or length > 65
            or len(adj[p]) > 4
            or doors_for[p]
            and len(doors_for[p]) > 1
        ):
            return
        for q in sorted(adj[p] & guide):
            if q in ps or cid(q) != cid(p) or dist(before(q), a) < dist(a, b) + 0.001:
                continue
            if (
                len(ps) >= 2
                and dot(unit(before(ps[-2]), b), unit(b, before(q))) < -0.48
            ):
                continue
            walk(ps + [q], length + dist(b, before(q)))

    for p in sorted(guide):
        for q in sorted(adj[p] & guide):
            if cid(p) == cid(q):
                walk([p, q], dist(before(p), before(q)))
    taken = set()
    for ps, (score, move) in sorted(options.items(), key=lambda x: (-x[1][0], x[0])):
        if any(p in taken for p in ps[1:-1]) or any(
            t in taken and t in s.at and before(t) != orig.get(t, t)
            for t in [ps[0], ps[-1]]
        ):
            continue
        new = lambda p: move.get(p, before(p))
        if any(
            dist(before(q), new(q)) > 1.0
            or any(dist(new(q), x) > dist(before(q), x) + 0.18 for x in doors_for[q])
            for q in move
            if doors_for[q]
        ):
            continue
        # Do not increase through-run bends across the local junctions.
        relevant = set().union(*(refs[p] for p in move))
        delta = sum(
            bends(list(map(new, allchains[j]))) - bends(list(map(before, allchains[j])))
            for j in relevant
        )
        if delta > 0:
            continue
        edges = {pair(a, b) for a in move for b in adj[a]}
        increase = sum(
            dist(new(a), new(b)) - dist(before(a), before(b)) for a, b in edges
        )
        if increase > 0.03:
            continue
        if any(
            dist(new(a), new(b)) > dist(before(a), before(b)) + 2
            for a, b in edges
            if a in vertexIDs and vertexIDs[a] and vertexIDs[b]
        ):
            continue
        if s.apply(move, "open", ps):
            taken.update(ps)
    print("open-floor options", len(options), "accepted", s.tests["open"])


if __name__ == "__main__":
    plan = load("initial")
    orig = {tuple(p): tuple(q) for p, q in plan["moves"]}
    reject = set()
    for attempt in range(12):
        s = Fit(reject)
        s.at = orig.copy()
        s.equal = plan["equal"]
        s.joined = {pos[v] for u, v, c, t in s.equal} | {
            pos[u] for u, v, c, t in s.equal
        }
        s.changed = set(plan["changed"])
        sweep(s)
        tasks = s.tasks()
        state = {
            **plan,
            "moves": list(s.at.items()),
            "actions": plan["actions"] + s.actions,
            "changed": sorted(s.changed),
            "openChecks": s.tests,
        }
        out("proposed-open.json", state)
        out("proposed-open-tests.json", tasks)
        if os.getenv("PROPOSE_ONLY"):
            break
        status = proof(tasks)
        reject.update(t for t, k in zip(tasks, status) if k != "pass")
        if set(status) == {"pass"}:
            out("geometry.json", state)
            out("fit-tests.json", tasks)
            shutil.copyfile(base / "last-receipt.json", base / "fit-tests.json.checked")
            break
    else:
        raise RuntimeError("No complete strip receipt")
