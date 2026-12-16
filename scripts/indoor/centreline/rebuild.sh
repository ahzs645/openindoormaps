#!/usr/bin/env bash
# Run inside the matching OpenIndoorMaps checkout with scripts at their package paths.
set -euo pipefail
if [ "$#" -ne 3 ]; then
    echo 'Usage: bash rebuild.sh SOURCE_DIR BASELINE_INPUT NEW_WORK_DIR' >&2
    exit 2
fi
source_dir=$(realpath "$1")
export HALLWAY_BASE=$(realpath "$2")
mkdir "$3"
export CENTRE_WORK=$(realpath "$3")
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../../.."
cache=public/data/unbc-routing/3afe11db8c36e74b147724290545c77bca4efe0d35718445271f00316611f36a.json.gz
master="$source_dir/UNBC.rotunda.reviter.zip"
viewer="$source_dir/UNBC-upper-landing-viewer.zip"
work=$CENTRE_WORK
release=$work/release
unset PROPOSE_ONLY
run_native() {
    local script="$1"
    shift
    node --max-old-space-size=6200 --expose-gc --import tsx "$here/$script.ts" "$master" "$viewer" "$cache" "$work" "$@"
}
node_modules/.bin/tsc --pretty false -p "$here/tsconfig.json"
run_native inspect
run_native qualify listen > "$work/qualify.log" 2>&1 &
worker=$!
trap 'touch "$work/stop"' EXIT
python "$here/gaps.py"
python "$here/repair.py"
run_native verify-seam
python "$here/fit.py"
cp "$work/geometry.json" "$work/initial.json"
python "$here/open_runs.py"
python "$here/splice.py"
python "$here/junctions.py"
touch "$work/stop"
wait "$worker"
python "$here/assemble.py"
python "$here/render.py" "$release"
node "$here/verify.mjs" "$release"
node --import tsx "$here/../hallway-extension/export.ts" "$master" "$release"
python "$here/workbook.py" "$release"
python "$here/browser.py" "$release" "$work/screens"
python "$here/comparison.py" "$release"
