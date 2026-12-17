"""Exercise the direct body mutation verdicts without rendering or touching artwork."""
import contextlib
import io
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

import body_driver
import driver


MODES = ("body-mutants", "all-mutants")
KIND = {"missing_slot": "e", "flipped_facing": "f", "removed_knee": "g", "zero_overlap": "h"}
KILLS = dict.fromkeys("efgh", "KILLED")


def observation(character, trial, baseline, survivor):
    """A full control includes combined poses. Focused trials only measure single poses."""
    full = trial is None and baseline != "partial"
    failures = {"completeness": [], "facing": [], "per_joint": []}
    if full:
        failures["combined"] = ["pair/hip/torso"] if baseline == "red" else []
    if character == "trenchcoat":
        # These historical failures must not count as new kills for e or f.
        failures["completeness"].append("bone/knee_left")
        failures["facing"].append("aim/old")
    gap = 0
    if trial and trial != survivor:
        if trial == "e":
            failures["completeness"].append("slot/head_face")
        elif trial == "f":
            failures["facing"].append("idle/new")
        elif trial == "g":
            failures["completeness"].append("bone/knee_left")
        elif trial == "h":
            failures["per_joint"].append("single/right_fore/max/right_fore")
            gap = 2
    tests = {name: {"passed": not ids, "errors": [{"case_id": key} for key in ids]}
             for name, ids in failures.items()}
    seam = {"kind": "single", "pose": "single/right_fore/max", "joint": "right_fore",
            "gap_pixels": gap}
    return {"character": character, "full_acceptance_run": full,
            "passed": not any(failures.values()), "tests": tests, "joints": [seam]}


class BodyMutantBaseline(unittest.TestCase):
    def invoke(self, mode, *, character="char2", baseline="green", survivor=None,
               skip_knee=False, legacy=True):
        """Keep CLI dispatch, failure comparisons, evidence assembly and exit status real."""
        with tempfile.TemporaryDirectory(dir=driver.TEMP) as tmp:
            scratch = Path(tmp)
            prototype = scratch / "prototype"
            results = prototype / "tests" / "results" / character
            results.mkdir(parents=True)
            shutil.copyfile(driver.PROTOTYPE / "characters.yml", prototype / "characters.yml")

            def plant(project, kind, selected):
                self.assertEqual(selected, character)
                if skip_knee and kind == "removed_knee":
                    return {"skip": "knee_left is already absent"}
                (project / "trial").write_text(KIND[kind])
                return {"files_changed": ["trial"]}

            def render(project, output, *, full=True, announce=True, character):
                trial = None if project == prototype else (project / "trial").read_text()
                self.assertEqual(full, trial is None, "only the baseline requests all poses")
                report = observation(character, trial, baseline, survivor)
                output.write_text(json.dumps(report))
                return report

            log = io.StringIO()
            with (
                patch.object(sys, "argv", ["driver.py", mode, "--character", character]),
                patch.object(driver, "PROTOTYPE", prototype),
                patch.object(driver, "TEMP", scratch),
                patch.object(driver, "RERUN_COMMAND", None),
                patch.object(driver, "DEFERRED_EVIDENCE", None),
                patch.object(driver, "guard"),
                patch.object(driver, "mutation_guard"),
                patch.object(driver, "mutants", return_value=legacy) as run_legacy,
                patch.object(body_driver, "plant", side_effect=plant),
                patch.object(body_driver, "body_suite", side_effect=render),
                contextlib.redirect_stdout(log), contextlib.redirect_stderr(log),
            ):
                code = driver.main()
            self.assertEqual(run_legacy.call_count, int(mode == "all-mutants"))
            self.assertEqual(json.loads((results / "body.json").read_text()),
                             observation(character, None, baseline, survivor))
            report = json.loads((results / "mutants.json").read_text())
            self.assertCountEqual([entry["mutant"] for entry in report], "efgh")
            evidence = {item["mutant"]: item for item in report}
            for name, item in evidence.items():
                if item["status"] != "CANNOT_PLANT":
                    self.assertEqual(json.loads((results / f"mutant-{name}.json").read_text()),
                                     observation(character, name, baseline, survivor))
            return code, {n: item["status"] for n, item in evidence.items()}, evidence, log.getvalue()

    def test_four_kills_require_a_green_full_char2_baseline(self):
        for mode in MODES:
            reasons = {}
            for baseline, reason in (("red", r"\bfail(?:ed|s|ing|ure)?\b|\bred\b|not pass|passed.*false"),
                                     ("partial", "partial|incomplete|full")):
                with self.subTest(mode=mode, baseline=baseline):
                    code, statuses, _, log = self.invoke(mode, baseline=baseline)
                    self.assertEqual(statuses, KILLS)
                    self.assertEqual(code, 1, log)
                    lines = [line for line in log.lower().splitlines() if "baseline" in line]
                    self.assertTrue(lines, log)
                    reasons[baseline] = " ".join(lines)
                    self.assertRegex(reasons[baseline], reason)
            if len(reasons) == 2:
                self.assertNotEqual(reasons["red"], reasons["partial"])

    def test_green_full_and_four_kills_pass_with_trial_evidence(self):
        for mode in MODES:
            with self.subTest(mode=mode):
                code, statuses, evidence, log = self.invoke(mode)
                self.assertEqual(code, 0, log)
                self.assertEqual(statuses, KILLS)
                self.assertEqual(evidence["e"]["new_failure_cases"], ["slot/head_face"])
                self.assertEqual(evidence["h"]["worsened_joints"], [
                    {"pose": "single/right_fore/max", "joint": "right_fore", "before": 0, "after": 2}
                ])

    def test_every_char2_kill_is_required(self):
        for name in KILLS:
            with self.subTest(survivor=name):
                code, statuses, _, log = self.invoke("body-mutants", survivor=name)
                self.assertEqual(code, 1, log)
                self.assertEqual(statuses, {**KILLS, name: "SURVIVED"})
        code, statuses, _, log = self.invoke("all-mutants", skip_knee=True)
        self.assertEqual(code, 1, log)
        self.assertEqual(statuses, dict(KILLS, g="CANNOT_PLANT"))

    def test_all_mutants_still_requires_a_passing_legacy_phase(self):
        code, statuses, _, log = self.invoke("all-mutants", legacy=False)
        self.assertEqual(statuses, KILLS)
        self.assertEqual(code, 1, log)

    def test_trenchcoat_can_start_red_and_skip_but_needs_new_failures(self):
        for survivor in (None, "f"):
            with self.subTest(survivor=survivor):
                code, statuses, evidence, log = self.invoke(
                    "body-mutants", character="trenchcoat", skip_knee=True, survivor=survivor)
                self.assertEqual(code, 0 if survivor is None else 1, log)
                self.assertEqual(statuses, dict(KILLS, g="CANNOT_PLANT",
                                                f="KILLED" if survivor is None else "SURVIVED"))
                self.assertIn("knee_left", evidence["g"]["skip"])
                self.assertEqual(evidence["f"]["new_failure_cases"],
                                 ["idle/new"] if survivor is None else [])


if __name__ == "__main__":
    unittest.main()
