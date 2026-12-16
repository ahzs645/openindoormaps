from build import *

old = json.load(open(r / "input/network.json"))


def distances(L, D):
    g = graph(L)
    G = nx.to_scipy_sparse_array(
        g, nodelist=range(max(g) + 1), dtype=np.float64, weight="weight", format="csr"
    )
    G.indices = G.indices.astype(np.int32)
    G.indptr = G.indptr.astype(np.int32)
    idx = np.array([t[5] for t in D])
    ok = np.where(idx >= 0)[0]
    mat = np.full((len(idx),) * 2, np.inf)
    mat[np.ix_(ok, ok)] = dijkstra(G, indices=idx[ok])[:, idx[ok]]
    np.fill_diagonal(mat, np.inf)
    return mat


def fingerprint(x):
    return hashlib.sha256(np.isfinite(x).tobytes()).hexdigest()


assert [row[9] for row in old["directory"]] == [row[9] for row in D]
a = distances(old["links"], old["directory"])
b = distances(l, d)
h = distances(L[:basesize], strictD)
m = distances(L, D)
for mat, name in [(a, "initial"), (b, "previous"), (h, "direct"), (m, "extended")]:
    print(name, int(np.isfinite(mat).sum()), fingerprint(mat))
assert (
    fingerprint(b) == net["summary"]["candidateHash"]
    and fingerprint(a) == net["summary"]["baselineHash"]
)
assert not (np.isfinite(b) & ~np.isfinite(h)).any()
assert np.allclose(h[np.isfinite(h)], m[np.isfinite(h)])
shortest = np.minimum.reduce([a, b, h])


def analyze(mat, line):
    mask = np.isfinite(mat)
    delta = line[mask] - mat[mask]
    assert np.isfinite(delta).all()
    big = np.where(mask & (line > mat + 0.1))
    return dict(
        pairs=len(delta),
        over10=int(sum(delta > 0.1)),
        under10=int(sum(delta < -0.1)),
        max=float(max(delta)),
        median=float(np.median(delta)),
        decrease=float(-min(delta)),
        average=float(np.mean(delta)),
    )


stats = dict(
    before=net["summary"]["after"],
    direct=sum(t[7] == "Campus" for t in strictD),
    model=sum(t[7] == "Campus" for t in D),
    originalTrips=int(np.isfinite(a).sum()),
    previousTrips=int(np.isfinite(b).sum()),
    directTrips=int(np.isfinite(h).sum()),
    modelTrips=int(np.isfinite(m).sum()),
    previousLonger=analyze(a, b),
    directVsOriginal=analyze(a, h),
    directVsPrevious=analyze(b, h),
    shortVsOriginal=analyze(a, shortest),
    shortVsPrevious=analyze(b, shortest),
)
print(stats)


def nets(folder, ln, pn, rows, f):
    directory = "release/" + folder
    (B / directory).mkdir(exist_ok=True, parents=True)
    save(
        directory + "/network.json",
        dict(
            source=net["source"],
            arcs=net["arcs"],
            vertices=V[:pn],
            positions=P[:pn],
            links=L[:ln],
            linkFields=net["linkFields"],
            directory=rows,
        ),
    )
    save(directory + "/router-tests.json", dict(candidateHash=fingerprint(f)))


nets("Hallways", basesize, strictCount, strictD, h)
nets("Room-access", len(L), len(P), D, m)
save("release/summary.json", stats)
