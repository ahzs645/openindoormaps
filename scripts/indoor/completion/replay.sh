#!/usr/bin/env bash
# Run from the extracted bundle root. Do not mutate the supplied release.
set -euo pipefail
root="$PWD"
code="$root/scripts/indoor/completion"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export R="$root/snapshot/previous" B="$work" H="$work" PYTHONDONTWRITEBYTECODE=1
cp -r "$root/snapshot/current/." "$work/"
mkdir -p "$work/release"
python "$code/prepare.py"
python "$code/render.py" "$work/release"
for layer in Hallways Room-access; do
    cmp "$work/release/$layer/network.json" "$root/release/$layer/network.json"
    cp "$root/release/$layer/"{UNBC-indoorRoutes.geojson,engine-tests.json} "$work/release/$layer/"
done
for f in UNBC-Navigator.html bend.json display.json expected.json branches.json review-658.csv outstanding.csv floors.csv doors.csv directory.csv distances.csv links.csv; do
    cmp "$work/release/$f" "$root/release/$f"
done
python - "$root/release" "$work/release" <<'PY'
import sys,numpy as np
from pathlib import Path
a,b=[np.load(Path(q)/'distances.npz',allow_pickle=False)for q in sys.argv[1:]]
assert a.files==b.files
for k in a.files:
    if k=='keys':assert np.array_equal(a[k],b[k])
    else:np.testing.assert_allclose(a[k],b[k],atol=1e-7,rtol=0)
PY
node "$code/verify.mjs" "$work/release"
cmp "$work/release/browser-router-checks.json" "$root/release/browser-router-checks.json"
echo 'PASS  Reproduced both networks, HTML, evidence tables, trip matrices and JavaScript checks.'
