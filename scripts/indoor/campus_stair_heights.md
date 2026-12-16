# Elevations for measured stairs

The compiler reads `campus_stair_heights.py` and its companion `campus_stair_heights.json`. Keep these two files together. Python 3.10 or newer suffices, using only the standard library.

```python
from campus_stair_heights import CHANGES, heights

if change_index in CHANGES:
    z_feet = heights(graph, change_index)
```

Pass an index in `graph["t"]`. The result is a new list of absolute native elevations in feet for the start vertex, each existing waypoint, and the end vertex in that order. A return journey reverses the complete XYZ sequence. Preserve graph XY exactly and invert chart Y only if exporting to a north-up coordinate system. The local plane called 1.25 is at 1 m elevation. A value such as 1.25 represents a plane ID.

The 11 placements retain 275 anchors, 252 positive rises and 12 horizontal segments. The two east flights in Building 05 have a final level segment at the upper landing. The repeated placements of the same staircase have distinct IFC records. Rescaling the Z range, using the number of waypoints as the step count or matching by assembly ID alone would lose those details.

The helper checks the source digest, transfer and edge identities, coordinates, physical planes, signed rise, riser count and 3D length. A changed path or unsupported transfer raises `ValueError`. It leaves the graph and route permissions unchanged. Apply the separate measured-stairs option and any closures in the planner. Door operation, public access and accessibility still require site confirmation.

## Replay

Run in the same folder with the desired graph file. Neither check requires the full project.

```sh
python -B test_campus_stair_heights.py /path/to/graph/publish.json
python -B verify_campus_stair_heights.py --graph /path/to/graph/publish.json --out /path/to/results
```

The second command emits `stair-anchors.csv` with all original and plotted XYZ points and `stair-checks.json` with the terminal joins, signed changes, level spans and geometry checks. The verifier follows the 61 distinct approach edges at all 22 terminals and checks the measured flags when supplied. The archived graph predates those flags.

Use optional `--trial /path/to/portable` to pin the full archived flights.json, flights.csv, approaches.csv and end-discs.csv. Add `--native /path/to/transfers` to check the original six source extracts, the exact assembly and run identities, all 275 source triples and all riser counts independently. The compact companion includes only the selected geometry and source references. Its SHA-256 digest is embedded in the Python module.
