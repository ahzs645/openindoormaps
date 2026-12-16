"""Build a shared straight-line mesh. This module only nominates geometry.
Changed strips, terminal halves and displaced junctions require separate replay."""

from proof import *
from gaps import owner, comp, counts
from scipy.spatial import cKDTree

# Insert existing coincident intermediate geometry consistently into overlapping paths.
# The new drawing points are not graph vertices and cannot join distinct paths.
splits = {}
cpts = defaultdict(list)
for p in sorted(guide):
    cpts[cid(p)].append(p)
for c, vs in cpts.items():
    idx = cKDTree([p[:2] for p in vs])
    for p, q in list(segment):
        if p not in guide or q not in guide or cid(p) != c or cid(q) != c:
            continue
        d = dist(p, q)
        if d < 0.02:
            continue
        mids = [
            vs[j]
            for j in idx.query_ball_point(
                [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], d / 2 - 1e-8
            )
            if deviation(p, q, vs[j]) < 1e-9
        ]
        if not mids:
            continue
        path = [p] + sorted(mids, key=lambda t: dist(t, p)) + [q]
        splits[p, q] = path
        splits[q, p] = path[::-1]
for i, ps in enumerate(geometries):
    path = [ps[0]]
    for a, b in zip(ps, ps[1:]):
        path.extend(splits.get((a, b), (a, b))[1:])
    geometries[i] = path
adj.clear()
inc.clear()
segment.clear()
for i, ps in enumerate(geometries):
    for p in ps:
        inc[p].add(i)
    for a, b in zip(ps, ps[1:]):
        if a == b:
            continue
        adj[a].add(b)
        adj[b].add(a)
        segment[pair(a, b)].add(i)
# A candidate bridge may only connect differing components, at their exact
# existing guide positions. Other checked alternatives are left out.
extra = []
g = nx.Graph()
g.add_nodes_from(set(comp.values()))
for d, u, v, c, k in sorted(load("bridge-clear")):
    if nx.has_path(g, comp[u], comp[v]):
        continue
    if owner(u) != k or owner(v) != k or not records[k]["ok"]:
        continue
    a, b = pos[u], pos[v]
    if a == b or nodes.get(verts[u][0], {}).get("kind") == "stair":
        continue
    if not counts[comp[u]] or not counts[comp[v]]:
        continue
    g.add_edge(comp[u], comp[v])
    extra.append((u, v, c, k))
    fixed.update((a, b))
    guide.difference_update((a, b))
# Point IDs are never snapped or renumbered. Fixed includes every physical
# door, landing and vertical transfer, even if its XY appears in a guide.
leaves = []
for cost, u, v, c, node, k, path in sorted(load("repairs")):
    if u >= 0 or not k or any(row[0] == k for row in leaves):
        continue
    if not counts[comp[v]]:
        continue
    leaves.append((k, v, c, node, path))
    fixed.add(pos[v])
    guide.discard(pos[v])
doors_for = defaultdict(list)
for p in sorted(guide):
    for q in sorted(adj[p] & fixed):
        if any(t.startswith("door:") for t in term[q]) and dist(p, q) < 9:
            doors_for[p].append(q)


def ends_for(c, a, b):
    return tuple(
        sorted(
            {
                v
                for p in (a, b)
                for v in term.get(p, ())
                if (c, v) in caps
                and tuple(nodes[v]["pointFeet"]) == p
                and nodes[v]["roomKey"] in faces[c][1]
            }
        )
    )


def internal(p):
    return [
        q
        for q in sorted(adj[p])
        if q in guide
        or q not in term
        and q not in fixed
        or (q in fixed and len(adj[q]) > 1 and not term.get(q))
        or (q in fixed and dist(p, q) > 6 and len(adj[p]) == 2)
    ]


def next_map():
    nxt = {}
    for p in sorted(guide):
        qs = internal(p)
        pairs = []
        for u, v in itertools.combinations(qs, 2):
            if dist(p, u) < 1e-7 or dist(p, v) < 1e-7:
                continue
            score = -dot(unit(p, u), unit(p, v))
            if score < (0.43 if len(qs) <= 2 else 0.70):
                continue
            pairs.append((-score, u, v))
        for _, a, b in sorted(pairs):
            if (a, p) in nxt or (b, p) in nxt:
                continue
            nxt[a, p] = b
            nxt[b, p] = a
    return nxt


def chains():
    nxt = next_map()
    visited = set()
    for a, b in sorted(nxt):
        if (b, a) in nxt or pair(a, b) in visited:
            continue
        ps = [a, b]
        while (ps[-2], ps[-1]) in nxt:
            q = nxt[ps[-2], ps[-1]]
            if q in ps or pair(q, ps[-1]) in visited:
                break
            visited.add(pair(ps[-1], q))
            ps.append(q)
        if len(ps) >= 3:
            yield ps


def turns(ps):
    return sum(
        abs(math.atan2(x[0] * y[1] - x[1] * y[0], dot(x, y)))
        for x, y in zip(
            [unit(a, b) for a, b in zip(ps, ps[1:])],
            [unit(a, b) for a, b in zip(ps[1:], ps[2:])],
        )
    )


allchains = list(chains())


class Fit:
    def __init__(self, reject):
        self.at = {}
        self.occupied = set()
        self.reject = reject
        self.actions = []
        self.changed = set()
        self.tests = Counter()
        self.equal = []
        self.joined = set()
        self.mesh = {p: set(v) for p, v in adj.items()}
        self.ordered = sorted(segment)
        self.lines = [sh.LineString([xy(a), xy(b)]) for a, b in self.ordered]
        self.spatial = sh.STRtree(self.lines)
        self.registry = {seg: i for i, seg in enumerate(self.ordered)}

    def there(self, p):
        return self.at.get(p, p)

    def apply(self, proposal, tag, chain=(), overlap=False):
        new = {p: q for p, q in proposal.items() if dist(self.there(p), q) > 1e-6}
        if not new:
            return False
        self.tests["candidates"] += 1
        pt = lambda p: new.get(p, self.there(p))
        for p, q in new.items():
            if p in fixed or p not in guide or p[2] != q[2]:
                return False
            if not corner(cid(p), q) or sq(cid(p), q) in self.reject:
                self.tests["corner"] += 1
                return False
        incident = {pair(p, a) for p in new for a in self.mesh[p]}
        revised = {}
        for a, b in sorted(incident):
            x, y = pt(a), pt(b)
            c = cid(a if a in guide else b)
            if x == y:
                if overlap or self.there(a) == self.there(b):
                    continue
                return False
            if dist(x, y) < 1e-6 or dist(x, y) > dist(a, b) + (
                6.5 if tag == "open" else 4.5
            ):
                return False
            e = ends_for(c, a, b)
            if trial(c, x, y, e) in self.reject or not strip(c, x, y, e):
                self.tests["strip"] += 1
                return False
            revised[a, b] = sh.LineString([xy(x), xy(y)])
        for seg, line in revised.items():
            a, b = seg
            # A move cannot introduce an unrelated crossing or land on a different branch.
            # Query against the original geometry enlarged by the motion budget.
            for idx in self.spatial.query(line, predicate="dwithin", distance=6.6):
                r, t = self.ordered[idx]
                if r[2] != a[2] or a in (r, t) or b in (r, t):
                    continue
                x, y = pt(r), pt(t)
                if x in (pt(a), pt(b)) or y in (pt(a), pt(b)) or x == y:
                    continue
                if (
                    line.bounds[0] > max(x[0], y[0])
                    or line.bounds[2] < min(x[0], y[0])
                    or line.bounds[1] > max(x[1], y[1])
                    or line.bounds[3] < min(x[1], y[1])
                ):
                    continue
                other = (
                    self.lines[idx]
                    if r == x and t == y
                    else sh.LineString([xy(x), xy(y)])
                )
                if sh.intersects(line, other) and not sh.intersects(
                    self.lines[self.registry[seg]], self.lines[idx]
                ):
                    self.tests["cross"] += 1
                    return False
        self.at.update(new)
        self.actions.append((tag, list(new), list(chain)))
        self.tests[tag] += 1
        for p in new:
            self.changed.update(inc[p])
        return True

    def project(self, ps, orthogonal):
        a, b = self.there(ps[0]), self.there(ps[-1])
        d = unit(a, b)
        L = dist(a, b)
        if L < 0.9:
            return None
        ts = [dot(vec(a, self.there(q)), d) for q in ps]
        if any(t - u < 1e-6 for u, t in zip(ts, ts[1:])):
            return None
        result = {}
        for j, p in enumerate(ps[1:-1], 1):
            if p in self.occupied:
                return None
            t = ts[j]
            if orthogonal and len(doors_for[p]) == 1:
                q = doors_for[p][0]
                u = dot(vec(a, q), d)
                if (
                    ts[j - 1] + 0.025 < u < ts[j + 1] - 0.025
                    and abs(u - t) < 1.75
                    and (j == 1 or dot(vec(a, result[ps[j - 1]]), d) < u - 0.02)
                ):
                    t = u
            dest = along(a, d, t)
            if dist(p, dest) > min(3.6, 0.15 * L + 0.32):
                return None
            result[p] = dest
        return result

    def run(self):
        # Prefer long, nearly axial runs. On refusal split at the largest deviation
        # and attempt both sides so that an obstruction cannot veto a whole level.
        import heapq

        queue = []

        def schedule(ps):
            if len(ps) < 3:
                return
            length = sum(dist(a, b) for a, b in zip(ps, ps[1:]))
            heapq.heappush(queue, (-length, tuple(ps)))

        for ps in allchains:
            schedule(ps)
        while queue:
            _, ps = heapq.heappop(queue)
            a, b = ps[0], ps[-1]
            d, i = max((deviation(a, b, x), i) for i, x in enumerate(ps[1:-1], 1))
            ok = False
            if d <= 3.6 and (d > 0.00005 or any(doors_for[x] for x in ps[1:-1])):
                for orthogonal in (True, False):
                    q = self.project(ps, orthogonal)
                    if q and self.apply(q, "run", ps):
                        ok = True
                        self.occupied.update(ps)
                        break
            if not ok:
                if d < 0.00005:
                    continue
                if len(ps) > 4 and d < 1 and i in (1, len(ps) - 2):
                    i = len(ps) // 2
                schedule(ps[: i + 1])
                schedule(ps[i:])
        # Try one-station perpendicular projections where the longer fit could not move.
        for p in sorted(guide - self.occupied):
            if len(doors_for[p]) != 1:
                continue
            f = doors_for[p][0]
            around = sorted(adj[p] - {f})
            if len(around) not in (1, 2):
                continue
            a, b = self.there(around[0]), (
                self.there(around[1]) if len(around) == 2 else p
            )
            d = unit(a, b)
            q = along(a, d, dot(vec(a, f), d))
            if dist(p, q) < 0.02 or dist(p, q) > min(1.7, 0.85 * dist(p, f)):
                continue
            if len(around) == 2 and (
                dot(unit(p, a), unit(p, b)) > -0.82
                or min(dot(vec(a, q), d), dot(vec(q, b), d)) < 0.03
            ):
                continue
            if len(around) == 1 and dot(vec(a, q), d) < 0.1:
                continue
            if (
                dist(q, f) > 0.1
                and dist(q, f) < dist(p, f) - 0.0005
                and self.apply({p: q}, "square")
            ):
                self.occupied.add(p)
        self.merge()
        self.polish()

    def merge(self):
        for t in sorted(term):
            if not any(s.startswith("door:") for s in term[t]):
                continue
            pts = [p for p in sorted(adj[t] & guide) if len(doors_for[p]) == 1]
            if len(pts) < 2:
                continue
            pts = sorted(pts, key=lambda p: (-len(adj[p]), dist(t, p)))
            for p, q in itertools.combinations(pts, 2):
                if cid(p) == cid(q) and p not in self.joined and q not in self.joined:
                    self.combine(t, p, q)

    def combine(self, t, p, q):
        x, y = self.there(p), self.there(q)
        if dist(x, y) > 2.4 or dist(x, y) < 1e-5:
            return

        def stations(r):
            return [
                v
                for v in sorted(vertexIDs[r])
                if len(verts[v]) == 2
                and verts[v][0] in term[t]
                and any(t in geometries[i] and v in links[i][:2] for i in inc[r])
            ]

        if not stations(p) or not stations(q):
            return
        u, v = stations(p)[0], stations(q)[0]
        if comp[u] != comp[v]:
            return
        towards = [
            self.there(w) for w in sorted((adj[p] | adj[q]) - {t, p, q}) if w in guide
        ]
        candidates = []
        if len(towards) == 2:
            a, b = towards
            if dot(unit(x, a), unit(y, b)) < -0.5:
                d = unit(a, b)
                z = along(a, d, dot(vec(a, t), d))
                if (
                    dist(x, z) < 1.7
                    and dist(y, z) < 1.7
                    and min(dot(vec(a, z), d), dot(vec(z, b), d)) > 0.02
                ):
                    candidates.append(z)
        candidates.extend(sorted([x, y], key=lambda a: dist(a, t)))
        for z in candidates:
            if p in self.occupied and z != x and len(adj[p]) > 2:
                continue
            if q in self.occupied and z != y and len(adj[q]) > 2:
                continue
            if not corner(cid(p), z) or sq(cid(p), z) in self.reject:
                continue
            if self.apply({p: z, q: z}, "shared", overlap=True):
                self.equal.append((u, v, cid(p), next(iter(sorted(term[t])))))
                self.occupied.update([p, q])
                self.joined.update([p, q])
                break

    def polish(self):
        # Resolve residual kinks at run ends. Only replace subchains that improve
        # the continuation on both sides in aggregate, including nearby junctions.
        def metric(ps):
            t = 0
            for a, b, c in zip(ps, ps[1:], ps[2:]):
                ang = math.acos(max(-1, min(1, dot(unit(a, b), unit(b, c)))))
                if ang > 0.01745:
                    t += 1 + ang + ang * ang
            return t

        taboo = set(self.joined)
        targets = set()
        for c in load("seam-checks"):
            if not c["failures"]:
                targets.add(pos[c["v"]])
        taboo.update(targets)
        index = defaultdict(list)
        for ps in allchains:
            for p in ps:
                index[p].append(ps)
        for n in (7, 4, 3, 2):
            for chain in allchains:
                if len(chain) <= n:
                    continue
                for j in range(len(chain) - n):
                    ps = chain[j : j + n + 1]
                    ins = ps[1:-1]
                    if any(
                        q in taboo or q not in guide or len(index[q]) > 1 for q in ins
                    ):
                        continue
                    xy = [self.there(t) for t in ps]
                    a, b = xy[0], xy[-1]
                    d = unit(a, b)
                    if dist(a, b) < 0.85 or metric(xy) < 1.0:
                        continue
                    ts = [dot(vec(a, q), d) for q in xy]
                    if any(t - u < 0.00001 for u, t in zip(ts, ts[1:])):
                        continue
                    updates = {q: along(a, d, t) for q, t in zip(ins, ts[1:-1])}
                    if any(
                        dist(p, q) > 3.6
                        or dist(self.there(p), q) > min(1.65, dist(a, b) * 0.17)
                        for p, q in updates.items()
                    ):
                        continue
                    if any(
                        doors_for[p]
                        and any(
                            dist(q, t) > dist(self.there(p), t) + 0.30
                            for t in doors_for[p]
                        )
                        for p, q in updates.items()
                    ):
                        continue
                    around = chain[max(0, j - 1) : j + n + 2]
                    if (
                        metric([updates.get(pt, self.there(pt)) for pt in around])
                        > metric([self.there(pt) for pt in around]) - 0.5
                    ):
                        continue
                    if self.apply(updates, "refined", ps):
                        taboo.update(ins)

    def tasks(self):
        tasks = set()
        for p, q in self.at.items():
            if q != p:
                tasks.add(sq(cid(p), q))
            for r in adj[p]:
                b = self.there(r)
                if q != b:
                    tasks.add(trial(cid(p), q, b, ends_for(cid(p), p, r)))
        for u, v, c, t in self.equal:
            tasks.add(sq(c, self.there(pos[u])))
        return sorted(tasks)


if __name__ == "__main__":
    print(
        "mesh",
        len(segment),
        len(allchains),
        sum(len(ps) - 2 for ps in allchains),
        len(splits) // 2,
        "extra",
        extra,
    )
    reject = set()
    for n in range(20):
        s = Fit(reject)
        s.run()
        tasks = s.tasks()
        print("moved", len(s.at), "links", len(s.changed), "tasks", len(tasks), s.tests)
        state = dict(
            moves=list(s.at.items()),
            equal=s.equal,
            actions=s.actions,
            extra=extra,
            leaves=leaves,
            changed=sorted(s.changed),
            tests=s.tests,
        )
        out("proposal.json", state)
        if os.getenv("PROPOSE_ONLY"):
            break
        status = proof(tasks)
        reject.update(t for t, k in zip(tasks, status) if k != "pass")
        if set(status) == {"pass"}:
            out("geometry.json", state)
            out("fit-tests.json", tasks)
            break
