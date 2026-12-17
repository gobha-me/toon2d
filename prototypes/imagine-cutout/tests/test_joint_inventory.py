"""Exercise the legacy suite's joint-limit verdict without launching Godot."""
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image

import driver


CHARACTERS = json.loads((driver.PROTOTYPE / "characters.yml").read_text())["characters"]


def key(row):
    return row["mode"], row["joint"], row["limit"]


def observations(character):
    config = CHARACTERS[character]
    subject = json.loads((driver.PROTOTYPE / config["subject"]).read_text())
    return [
        dict(mode=mode, joint=bone["name"], limit=limit, angle=angle,
             root=bone["parent"] is None, radius=32 if mode == "hd" else 3,
             prefix=f"{mode}-{bone['name']}-{limit}")
        for mode in config["legacy_scenes"]
        for bone in subject["bones"]
        for limit, angle in zip(("min", "max"), bone["rotation_limits_deg"], strict=True)
    ]


class JointInventory(unittest.TestCase):
    def exercise(self, character, rows, *, gap=None, bones=None):
        """Stand in for the renderer. Keep the manifest loader, PNG oracle and report real."""
        config = CHARACTERS[character]

        def render(command, project, log):
            log.touch()
            if "--" not in command:
                return  # import
            phase, directory = command[-2:]
            captures = Path(directory)
            if phase == "observe":
                cases = {f"{mode}/{case}": [] for mode in config["legacy_scenes"]
                         for case in range(1, 5)}
                (captures / "observed.json").write_text(json.dumps({"cases": cases, "samples": {}}))
                return
            self.assertEqual(phase, "render")
            for row in rows:
                prefix = captures / row["prefix"]
                size = 2 * row["radius"] + 8
                image = Image.new("RGBA", (size, size), "black")
                image.save(f"{prefix}-parent.png")
                image.save(f"{prefix}-child.png")
                if key(row) == gap:
                    image.putpixel((size // 2, size // 2), (255, 0, 255, 255))
                image.save(f"{prefix}-actual.png")
            (captures / "captures.json").write_text(json.dumps({"captures": rows}))

        with tempfile.TemporaryDirectory(dir=driver.TEMP) as tmp:
            root = Path(tmp)
            source = root / "source"
            for path in ("characters.yml", config["manifest"], config["subject"]):
                (source / path).parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(driver.PROTOTYPE / path, source / path)
            if bones is not None:
                path = source / config["subject"]
                subject = json.loads(path.read_text())
                subject["bones"] = bones
                path.write_text(json.dumps(subject))
            report = root / "verdict.json"
            with (patch.object(driver, "TEMP", root), patch.object(driver, "guard"),
                  patch.object(driver, "heavy", side_effect=render)):
                result = driver.suite(source, report, announce=False, character=character)
            self.assertEqual(json.loads(report.read_text()), result)
            self.assertTrue(all(result["tests"][str(n)]["passed"] for n in range(1, 5)))
            return result

    def rejection(self, result):
        case = result["tests"]["5"]
        self.assertFalse(case["passed"], "test 5 certified invalid observations")
        self.assertFalse(result["passed"], "joint failure did not propagate to the suite")
        self.assertTrue(case["errors"])
        return " ".join(case["errors"]).lower()

    def test_complete_in_any_order_keeps_real_pixel_evidence(self):
        for character, count in (("trenchcoat", 84), ("char2", 30)):
            with self.subTest(character=character):
                rows = observations(character)
                self.assertEqual(len(rows), count)
                result = self.exercise(character, rows[::-1])
                self.assertTrue(result["passed"], result["tests"]["5"]["errors"])
                self.assertCountEqual(map(key, result["joints"]), map(key, rows))
                for row in result["joints"]:
                    self.assertGreater(row["stencil_pixels"], 0)
                    self.assertEqual(row["gap_pixels"], 0)

    def test_empty_and_partial_captures_fail(self):
        for character in ("trenchcoat", "char2"):
            rows = observations(character)
            with self.subTest(character=character, problem="empty"):
                self.rejection(self.exercise(character, []))
            with self.subTest(character=character, problem="last limit missing"):
                errors = self.rejection(self.exercise(character, rows[:-1]))
                self.assertRegex(errors, "missing|absent|expected")
                for part in key(rows[-1]):
                    self.assertIn(part, errors)

    def test_replacing_max_with_a_second_min_keeps_count_but_fails(self):
        for character in ("trenchcoat", "char2"):
            with self.subTest(character=character):
                rows = observations(character)
                rows[-1] = rows[-2].copy()
                errors = self.rejection(self.exercise(character, rows))
                self.assertRegex(errors, "duplicat|repeat|more than once")
                for part in key(rows[-1]):
                    self.assertIn(part, errors)

    def test_repeating_a_valid_slot_without_losing_any_other_is_still_a_duplicate(self):
        rows = observations("char2")
        extra = dict(rows[-1], prefix="another-render")
        errors = self.rejection(self.exercise("char2", rows + [extra]))
        self.assertRegex(errors, "duplicat|repeat|more than once")
        for part in key(extra):
            self.assertIn(part, errors)

    def test_unexpected_keys_even_when_all_required_observations_are_present(self):
        for field, value in (("mode", "pixel"), ("joint", "ghost"), ("limit", "mid")):
            with self.subTest(field=field):
                rows = observations("char2")
                extra = {**rows[0], field: value, "prefix": "extra"}
                errors = self.rejection(self.exercise("char2", rows + [extra]))
                self.assertRegex(errors, "unexpected|unknown|extra|invalid")
                self.assertIn(value, errors)

    def test_subject_requires_observations_for_an_additional_bone(self):
        config = CHARACTERS["char2"]
        bones = json.loads((driver.PROTOTYPE / config["subject"]).read_text())["bones"]
        bones.append(dict(bones[-1], name="added_tip"))
        errors = self.rejection(self.exercise("char2", observations("char2"), bones=bones))
        self.assertIn("added_tip", errors)

    def test_an_empty_subject_cannot_make_zero_captures_complete(self):
        self.rejection(self.exercise("char2", [], bones=[]))

    def test_full_inventory_still_rejects_a_one_pixel_gap(self):
        rows = observations("trenchcoat")
        target = key(rows[-1])
        result = self.exercise("trenchcoat", rows, gap=target)
        self.rejection(result)
        self.assertEqual([(key(row), row["gap_pixels"]) for row in result["joints"]
                          if not row["passed"]], [(target, 1)])


if __name__ == "__main__":
    unittest.main()
