"""Booklet box audit tests: generated synthetic responses only; stdlib unittest."""
from __future__ import annotations

import math
import unittest

from eval import booklet_boxes as bb


def crop(x=0.1, y=0.2, w=0.3, h=0.1):
    return dict(x=x, y=y, w=w, h=h)


class GeometryTests(unittest.TestCase):
    def test_missing_null_and_numeric_zeros_are_none(self):
        for value in (None, crop(0, 0, 0, 0), crop(-0.0, 0, 0, 0)):
            with self.subTest(value=value):
                self.assertEqual(bb.check_crop(value), bb.BoxCheck("none"))

    def test_finite_check_does_not_coerce_and_precedes_size(self):
        for value in (math.nan, math.inf, -math.inf, "0.1", None, True, 10 ** 1000):
            with self.subTest(type=type(value)):
                self.assertEqual(bb.check_crop(crop(x=value, w=-1)),
                                 bb.BoxCheck("invalid", "not_finite"))
        for value in ({}, [], [0, 0, 0, 0], "synthetic", crop(False, 0, 0, 0)):
            self.assertEqual(bb.check_crop(value), bb.BoxCheck("invalid", "not_finite"))

    def test_size_check_precedes_bounds(self):
        for value in (crop(w=-0.1), crop(h=0), crop(x=-0.5, w=0)):
            self.assertEqual(bb.check_crop(value), bb.BoxCheck("invalid", "not_positive"))

    def test_inside_box_is_preserved(self):
        self.assertEqual(bb.check_crop(crop()), bb.BoxCheck("usable", box=(0.1, 0.2, 0.3, 0.1)))
        self.assertEqual(bb.check_crop(crop(0, 0, 1, 1)).box, (0, 0, 1, 1))

    def test_small_overshoot_clamps_each_edge(self):
        cases = [(crop(x=-0.015), (0, 0.2, 0.285, 0.1)),
                 (crop(y=-0.015), (0.1, 0, 0.3, 0.085)),
                 (crop(x=0.9, w=0.115), (0.9, 0.2, 0.1, 0.1)),
                 (crop(y=0.9, h=0.115), (0.1, 0.9, 0.3, 0.1))]
        for value, expected in cases:
            with self.subTest(value=value):
                check = bb.check_crop(value)
                self.assertEqual(check.state, "usable")
                for actual, target in zip(check.box, expected):
                    self.assertAlmostEqual(actual, target)

    def test_exact_tolerance_and_larger_overshoot(self):
        self.assertEqual(bb.check_crop(crop(-0.02, -0.02, 1.04, 1.04)).box, (0, 0, 1, 1))
        for value in (crop(x=-0.03), crop(y=-0.03), crop(x=0.9, w=0.13), crop(y=0.9, h=0.13)):
            self.assertEqual(bb.check_crop(value), bb.BoxCheck("invalid", "out_of_bounds"))

    def test_no_area_after_clamping_is_invalid(self):
        for value in (crop(x=-0.015, w=0.01), crop(y=-0.01, h=0.01), crop(x=1, w=0.01)):
            self.assertEqual(bb.check_crop(value), bb.BoxCheck("invalid", "out_of_bounds"))

    def test_iou_identical_disjoint_touching_and_partial(self):
        box = (0, 0, 0.5, 0.5)
        self.assertEqual(bb.intersection_over_union(box, box), 1)
        self.assertEqual(bb.intersection_over_union(box, (0.5, 0, 0.5, 0.5)), 0)
        self.assertEqual(bb.intersection_over_union(box, (0.6, 0.6, 0.1, 0.1)), 0)
        self.assertAlmostEqual(bb.intersection_over_union(box, (0.25, 0, 0.5, 0.5)), 1 / 3)

    def test_overlap_counts_boxes_once_and_threshold_is_strict(self):
        full, half = (0, 0, 1, 1), (0, 0, 0.5, 1)
        self.assertEqual(bb.overlapping_boxes([full, half]), 0)  # exactly 0.5
        self.assertEqual(bb.overlapping_boxes([full, full]), 2)
        self.assertEqual(bb.overlapping_boxes([full, full, full]), 3)
        self.assertEqual(bb.overlapping_boxes([full]), 0)


if __name__ == "__main__":
    unittest.main()
