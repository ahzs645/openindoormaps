#!/usr/bin/env bash
# Use a fresh scratch directory. Inputs and the application stay unchanged.
set -euo pipefail
if [ "$#" -ne 3 ]; then
    echo "Usage: bash rebuild.sh INPUT_DIRECTORY NEW_WORK_DIRECTORY PROPOSALS_JSON" >&2
    exit 2
fi
input=$(realpath "$1")
mkdir "$2"
work=$(realpath "$2")
proposals=$(realpath "$3")
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../../.."
cache=public/data/unbc-routing/3afe11db8c36e74b147724290545c77bca4efe0d35718445271f00316611f36a.json.gz
master="$input/UNBC.rotunda.reviter.zip"
viewer="$input/UNBC-upper-landing-viewer.zip"
atlas="$input/UNBC-campus-walking-atlas.zip"
node_modules/.bin/tsc --pretty false -p "$here/tsconfig.json"
unzip -p "$atlas" atlas-generator.zip > "$work/generator.zip"
unzip -p "$work/generator.zip" '*/upper-landing-release/audit/stops.json' > "$work/stops.json"
run_check() {
    local script="$1"
    shift
    node --max-old-space-size=5400 --expose-gc --import tsx "$here/$script.ts" "$master" "$viewer" "$cache" "$@"
}
run_check check "$work/final" "$proposals"
run_check stops "$work/leaves" "$work/stops.json"
python "$here/build.py" "$input" "$work/final" "$work/leaves" "$work/release"
node "$here/verify.mjs" "$work/release"
node --import tsx "$here/export.ts" "$master" "$work/release"
python "$here/confirm.py" "$work/release" "$work/final" "$proposals"
python "$here/workbook.py" "$work/release"
