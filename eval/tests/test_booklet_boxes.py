"""Booklet box audit tests: generated synthetic responses only; stdlib unittest."""
from __future__ import annotations

import contextlib
import io
import json
import math
from pathlib import Path
import tempfile
import unittest
from unittest import mock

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

    def test_iou_of_tiny_positive_boxes_does_not_underflow(self):
        box = (0.2, 0.3, 1e-200, 1e-200)
        self.assertEqual(bb.intersection_over_union(box, box), 1)

    def test_overlap_counts_boxes_once_and_threshold_is_strict(self):
        full, half = (0, 0, 1, 1), (0, 0, 0.5, 1)
        self.assertEqual(bb.overlapping_boxes([full, half]), 0)  # exactly 0.5
        self.assertEqual(bb.overlapping_boxes([full, full]), 2)
        self.assertEqual(bb.overlapping_boxes([full, full, full]), 3)
        self.assertEqual(bb.overlapping_boxes([full]), 0)


class SummaryTests(unittest.TestCase):
    def test_counts_ignore_all_entry_content(self):
        response = {"entries": [
            {"id": "synthetic-private-id", "product": "synthetic-private-product"},
            {"crop": None}, {"crop": crop(0, 0, 0, 0)},
            {"crop": crop(x=math.nan)}, {"crop": crop(w=-1)}, {"crop": crop(x=-0.03)},
            {"crop": crop(x=-0.015)}, {"crop": crop(x=-0.015)},
        ], "person": {"name": "synthetic-private-person"}, "reads": 2}
        summary = bb.summarize([response])
        self.assertEqual(summary["entries"], 8)
        self.assertEqual(summary["boxes"]["none"], {"count": 3, "total": 8, "share": 3 / 8})
        self.assertEqual(summary["boxes"]["invalid"]["count"], 3)
        self.assertEqual(summary["boxes"]["usable"]["count"], 2)
        self.assertEqual(summary["overlapping_usable"], {"count": 2, "total": 2, "share": 1.0})
        self.assertTrue(all(metric["count"] == 1 for metric in summary["invalid_reasons"].values()))
        self.assertNotIn("synthetic-private", repr(summary))

    def test_no_cross_response_overlap(self):
        response = {"entries": [{"crop": crop()}]}
        summary = bb.summarize([response, response])
        self.assertEqual(summary["responses"], 2)
        self.assertEqual(summary["overlapping_usable"]["count"], 0)

    def test_empty_entries_have_no_undefined_share(self):
        summary = bb.summarize([{"entries": []}])
        self.assertEqual(summary["entries"], 0)
        self.assertIsNone(summary["boxes"]["none"]["share"])
        self.assertIsNone(summary["overlapping_usable"]["share"])

    def test_malformed_responses_fail_with_fixed_message(self):
        for response in (None, [], {}, {"entries": None}, {"entries": ["synthetic-private"]}):
            with self.assertRaisesRegex(bb.AuditError, "^invalid response structure$"):
                bb.summarize([response])


class TruthTests(unittest.TestCase):
    def test_every_truth_entry_counts_including_missing_and_unusable(self):
        response = {"entries": [{"id": "perfect", "crop": crop(0, 0, 1, 1)},
                                {"id": "partial", "crop": crop(0, 0, 0.5, 1)},
                                {"id": "none", "crop": None},
                                {"id": "invalid", "crop": crop(w=-1)}]}
        truth = {"synthetic.json": {key: crop(0, 0, 1, 1)
                                    for key in ("perfect", "partial", "missing", "none", "invalid")}}
        result = bb.truth_metrics({"synthetic.json": response}, truth)
        self.assertEqual(result["n"], 5)
        self.assertEqual(result["median_iou"], 0)
        self.assertEqual(result["iou_at_least_0_5"], {"count": 2, "total": 5, "share": 0.4})
        self.assertEqual(result["zero_iou_prediction_counts"], {"missing": 1, "none": 1, "invalid": 1})

    def test_truth_boxes_use_same_clamping_rule(self):
        response = {"entries": [{"id": "e1", "crop": crop(0, 0, 1, 1)}]}
        result = bb.truth_metrics({"synthetic.json": response},
                                  {"synthetic.json": {"e1": crop(-0.02, 0, 1.02, 1)}})
        self.assertEqual(result["median_iou"], 1)
        for value in (None, crop(0, 0, 0, 0), crop(x=math.nan), crop(w=-1), crop(x=-0.03)):
            with self.subTest(value=value), self.assertRaisesRegex(bb.AuditError, "^invalid truth box$"):
                bb.truth_metrics({"synthetic.json": response}, {"synthetic.json": {"e1": value}})

    def test_unmatched_responses_error_contains_count_only(self):
        with self.assertRaisesRegex(bb.AuditError, "^unmatched truth references: 2$"):
            bb.truth_metrics({}, {"synthetic-secret-filename.json": {"secret-id1": crop(), "secret-id2": crop()}})

    def test_unknown_response_with_empty_truth_still_fails_without_names(self):
        with self.assertRaisesRegex(bb.AuditError, "^unmatched truth references: 0$"):
            bb.truth_metrics({}, {"synthetic-secret-filename.json": {}})

    def test_malformed_truth_and_ambiguous_response_ids_fail(self):
        for truth in (None, [], {"synthetic.json": []}):
            with self.assertRaisesRegex(bb.AuditError, "^invalid truth structure$"):
                bb.truth_metrics({}, truth)
        for entries in ([{"id": "e1"}, {"id": "e1"}], [{"id": []}], [{}]):
            with self.assertRaises(bb.AuditError):
                bb.truth_metrics({"synthetic.json": {"entries": entries}}, {"synthetic.json": {"e1": crop()}})

    def test_empty_truth_has_no_fabricated_accuracy(self):
        result = bb.truth_metrics({}, {})
        self.assertEqual(result["n"], 0)
        self.assertIsNone(result["median_iou"])
        self.assertIsNone(result["iou_at_least_0_5"]["share"])


class CliTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        # resolved: on macOS the temp folder is under /var, a symlink to /private/var, and the guard compares
        # resolved paths
        self.root = Path(self.temp.name).resolve()
        self.repo = self.root / "repository"
        self.repo.mkdir()
        self.other_worktree = self.root / "other-worktree"
        self.other_worktree.mkdir()
        self.inputs = self.root / "inputs"
        self.inputs.mkdir()
        self.out = self.root / "output" / "report.v1"
        self.addCleanup(mock.patch.stopall)
        mock.patch.object(bb, "REPO_ROOT", self.repo).start()
        mock.patch.object(bb, "repository_roots", return_value={self.repo, self.other_worktree}).start()

    def write(self, name, value):
        path = self.inputs / name
        path.write_text(json.dumps(value), encoding="utf-8")
        return path

    def run_cli(self, *args):
        stdout, stderr = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = bb.main([str(arg) for arg in args])
        return code, stdout.getvalue(), stderr.getvalue()

    def test_folder_file_dedup_bom_and_outputs_never_echo_private_fields(self):
        response = {"entries": [{"id": "secret-entry-id", "crop": crop(), "date": "secret-date",
                                  "product": "secret-product", "lot": "secret-lot", "notes": "secret-note"}],
                    "person": {"name": "secret-person"}, "reads": 2}
        source = self.write("secret-booklet-name.json", response)
        source.write_text("\ufeff" + json.dumps(response), encoding="utf-8")
        code, stdout, stderr = self.run_cli(self.inputs, source, "--out", self.out)
        self.assertEqual(code, 0, stderr)
        payload = json.loads(Path(str(self.out) + ".json").read_text(encoding="utf-8"))
        report = Path(str(self.out) + ".md").read_text(encoding="utf-8")
        self.assertEqual(payload["responses"], 1)
        self.assertEqual(payload["boxes"]["usable"]["count"], 1)
        self.assertIsNone(payload["truth"])
        self.assertIn("not measured", report)
        self.assertEqual(stdout, report)
        self.assertEqual(stderr, "")
        all_output = stdout + stderr + json.dumps(payload) + report
        for value in ("secret-", str(source), str(self.out), "coordinates"):
            self.assertNotIn(value, all_output)

    def test_nan_infinity_and_bad_crop_are_classified_not_json_parse_errors(self):
        source = self.write("synthetic.json", {"entries": [{"crop": crop(x=math.nan)},
                                                          {"crop": crop(h=math.inf)}, {"crop": {}}]})
        code, _, error = self.run_cli(source, "--out", self.out)
        self.assertEqual(code, 0, error)
        result = json.loads(Path(str(self.out) + ".json").read_text())
        self.assertEqual(result["boxes"]["invalid"]["count"], 3)

    def test_truth_in_input_folder_is_not_loaded_as_response(self):
        self.write("synthetic.json", {"entries": [{"id": "e1", "crop": crop()}]})
        truth = self.write("truth.json", {"synthetic.json": {"e1": crop(), "e2": crop()}})
        code, stdout, stderr = self.run_cli(self.inputs, "--truth", truth, "--out", self.out)
        self.assertEqual(code, 0, stderr)
        self.assertNotIn("synthetic.json", stdout)
        result = json.loads(Path(str(self.out) + ".json").read_text())
        self.assertEqual(result["responses"], 1)
        self.assertEqual(result["truth"]["n"], 2)
        self.assertEqual(result["truth"]["zero_iou_prediction_counts"]["missing"], 1)

    def test_truth_rejects_duplicate_basenames_but_plain_audit_can_count_them(self):
        one = self.write("same.json", {"entries": []})
        second = self.inputs / "nested"
        second.mkdir()
        two = second / "same.json"
        two.write_text('{"entries": []}')
        truth = self.write("truth.json", {})
        code, _, _ = self.run_cli(one, two, "--out", self.out)
        self.assertEqual(code, 0)
        code, stdout, stderr = self.run_cli(one, two, "--truth", truth, "--out", self.out)
        self.assertEqual(code, 2)
        self.assertEqual(stdout, "")
        self.assertEqual(stderr, "error: duplicate response basenames with --truth\n")

    def test_required_out_and_parser_errors_hide_all_argument_values(self):
        for args in (("secret-missing-file.json",),
                     ("secret-path.json", "--private-secret-option", "secret-value", "--out", self.out)):
            code, stdout, stderr = self.run_cli(*args)
            self.assertEqual(code, 2)
            self.assertEqual(stdout, "")
            self.assertEqual(stderr, "error: invalid arguments; use --help\n")

    def test_repository_outputs_require_synthetic_and_exact_results_subtree(self):
        source = self.write("synthetic.json", {"entries": []})
        inside = self.repo / "eval" / "results" / "synthetic-report"
        for prefix, flags in ((inside, []), (self.repo / "other", ["--synthetic"]),
                              (self.other_worktree / "eval" / "results" / "report", ["--synthetic"]),
                              (self.repo / "eval" / "results" / ".." / "escaped", ["--synthetic"])):
            code, _, error = self.run_cli(source, "--out", prefix, *flags)
            self.assertEqual(code, 2, error)
            self.assertIn("repository output requires", error)
            self.assertNotIn(str(prefix), error)
        code, _, error = self.run_cli(source, "--out", inside, "--synthetic")
        self.assertEqual(code, 0, error)
        self.assertTrue(Path(str(inside) + ".json").is_file())

    def test_resolved_symlink_output_cannot_bypass_repository_guard(self):
        link = self.root / "link"
        try:
            link.symlink_to(self.repo, target_is_directory=True)
        except (OSError, NotImplementedError):
            self.skipTest("directory symlinks unavailable on this host")
        source = self.write("synthetic.json", {"entries": []})
        code, _, error = self.run_cli(source, "--out", link / "secret-output")
        self.assertEqual(code, 2, error)
        self.assertFalse((self.repo / "secret-output.json").exists())

    def test_malformed_unreadable_and_empty_inputs_hide_names_and_text(self):
        bad = self.inputs / "secret-filename.json"
        for text in ('{"entries": [secret-content]}', '{"entries": "secret-content"}',
                     '{"entries": [], "entries": ["secret-content"]}'):
            bad.write_text(text)
            code, stdout, stderr = self.run_cli(bad, "--out", self.out)
            self.assertEqual(code, 2)
            self.assertEqual(stdout, "")
            self.assertNotIn("secret", stderr)
            self.assertNotIn(str(bad), stderr)
        bad.unlink()
        for item in (bad, self.inputs):
            code, stdout, stderr = self.run_cli(item, "--out", self.out)
            self.assertEqual(code, 2)
            self.assertEqual(stdout, "")
            self.assertNotIn(str(item), stderr)
        self.assertFalse(Path(str(self.out) + ".json").exists())

    def test_explicit_response_or_truth_cannot_be_overwritten(self):
        source = self.write("audit.json", {"entries": []})
        other = self.write("other.json", {"entries": []})
        original = source.read_bytes()
        code, _, _ = self.run_cli(source, other, "--out", self.inputs / "audit")
        self.assertEqual(code, 2)
        self.assertEqual(source.read_bytes(), original)
        code, _, _ = self.run_cli(self.inputs, "--out", self.inputs / "audit")
        self.assertEqual(code, 2)
        self.assertEqual(source.read_bytes(), original)
        truth = self.write("truth.json", {})
        code, _, _ = self.run_cli(other, "--truth", truth, "--out", self.inputs / "truth")
        self.assertEqual(code, 2)
        self.assertEqual(truth.read_text(), "{}")

    def test_output_io_failure_is_sanitized(self):
        source = self.write("synthetic.json", {"entries": []})
        with mock.patch.object(Path, "write_text", side_effect=OSError("secret-file-and-data")):
            code, stdout, stderr = self.run_cli(source, "--out", self.out)
        self.assertEqual(code, 2)
        self.assertEqual(stdout, "")
        self.assertEqual(stderr, "error: cannot complete audit\n")


if __name__ == "__main__":
    unittest.main()
