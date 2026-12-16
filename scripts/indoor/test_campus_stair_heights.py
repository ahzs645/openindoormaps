"""Usage: python -B test_campus_stair_heights.py path/to/graph/publish.json"""

from pathlib import Path
import json, sys, unittest
from unittest.mock import patch
import campus_stair_heights as h
from verify_campus_stair_heights import audit


source = None


class HeightsTests(unittest.TestCase):
    def setUp(self):
        if source is None:
            self.skipTest("Run this script directly with the UNBC graph path")
        self.g = json.loads(source)

    def test_all_flights_and_landings(self):
        result, trace = audit(self.g, h._evidence())
        self.assertEqual(result["totals"]["anchors"], 275)
        self.assertEqual(self.g, json.loads(source))
        for i in h.CHANGES:
            z = h.heights(self.g, i)
            t = self.g["t"][i]
            self.assertEqual(z, [p[2] for p in h._evidence()["flights"][str(i)]["xyz"]])
            self.assertAlmostEqual((z[0] - z[-1]) * 0.3048, -t["up"])
            z[0] = -10
            self.assertNotEqual(h.heights(self.g, i)[0], -10)
        for i in (64, 65):
            z = h.heights(self.g, i)
            self.assertEqual(z[-2], z[-1])
        self.assertEqual(h.heights(self.g, 60)[0], 1 / 0.3048)

    def test_unselected_and_wrong_indices(self):
        for i in [
            None,
            -1,
            55.0,
            "55",
            True,
            6707,
            *set(range(len(self.g["t"]))) - set(h.CHANGES),
        ]:
            with self.assertRaises(ValueError):
                h.heights(self.g, i)

    def test_changed_links(self):
        g = self.g
        t = g["t"][55]
        e = g["e"][6707]
        for record, key, bad in [
            (t, "up", -3),
            (t, "steps", 21),
            (e, "rise", 2.9),
            (e, "m", 11),
            (e, "k", "ramp"),
            (t, "k", "local-steps"),
            (t, "edge", 6709),
            (t, "nativeId", "1500253"),
            (e, "change", 56),
            (t, "a", 6810),
            (e, "b", 6811),
            (g["levels"], "2", 4.5),
            (e, "via", e["via"][::-1]),
            (e, "via", e["via"][:-1]),
        ]:
            with self.subTest(key=key), patch.dict(record, {key: bad}):
                with self.assertRaises(ValueError):
                    h.heights(g, 55)
        e["via"][0][0] += 0.0001
        with self.assertRaises(ValueError):
            h.heights(g, 55)

    def test_non_matching_door(self):
        self.g["e"][6704]["door"] = 1499603
        with self.assertRaises(ValueError):
            audit(self.g, h._evidence())

    def test_hash_pin(self):
        h._evidence.cache_clear()
        with patch.object(h, "DATA_SHA256", "0" * 64):
            with self.assertRaises(ValueError):
                h.heights(self.g, 55)
        self.assertEqual(len(h.heights(self.g, 55)), 22)


if __name__ == "__main__":
    source = Path(sys.argv.pop(1)).read_bytes()
    unittest.main()
