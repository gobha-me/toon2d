"""Exercise the v2 wrapper with real Git tracking and tiny, renderer-free consumers."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


class ValidationInputs(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        root = Path(scratch.name).resolve()
        self.project = root / "repo/prototypes/imagine-cutout"
        self.source = root / "raw"
        self.source.mkdir()
        (self.source / "layer").write_text("original")
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        self.env.update(TMPDIR=str(root), CHECKOUT=str(self.project))
        tools = self.project / "tools"
        tools.mkdir(parents=True)
        shutil.copy2(Path(__file__).resolve().parents[1] / "tools/validate_v2.py", tools)
        images = self.project / "characters/char2/imagine-source"
        images.mkdir(parents=True)
        (images / "sample.png").write_bytes(b"image")
        self.sidecar = images / "sample.gen.json"
        self.sidecar.write_text("{}")
        tests = self.project / "tests"
        self.poses = tests / "results/body-parts/red-first.poses.json"
        self.poses.parent.mkdir(parents=True)
        self.poses.write_text('[{"id":"frozen"}]')
        (tests / "results/stale.txt").write_text("old report")

        # Only the subprocess consumers are stand-ins. Check both input contracts
        # from the wrapper's actual working directory, as the real controls do.
        (tests / "runner.sh").write_text("""set -eu
test "$1" = oracle
failed=0
test "$(cat tests/results/body-parts/red-first.poses.json)" = '[{"id":"frozen"}]' || failed=1
images=characters/char2/imagine-source
if git ls-files --error-unmatch -- "$images/sample.png"; then
    git ls-files --error-unmatch -- "$images/sample.gen.json" || {
        echo "untracked sidecar"
        failed=1
    }
else
    failed=1
fi
exit "$failed"
""")
        for script in ("run_tests", "run_body_tests", "run_mutants"):
            (tests / (script + ".sh")).write_text("""set -eu
test "$PWD" != "$CHECKOUT"
test -z "$(ls -A tests/results)"
echo "$0" > tests/results/phase.txt
""")
        with (tests / "run_mutants.sh").open("a") as stream:
            stream.write('test "$(cat src/layer)" = original\necho changed > src/layer\n')
        self.git("init", "-q", str(root / "repo"))
        self.git("add", "-f", ".")
        self.git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid",
                 "commit", "--no-gpg-sign", "-qm", "Tracked prototype inputs")

    def git(self, *args):
        subprocess.run(["git", *args], cwd=self.project, env=self.env, check=True)

    def invoke(self, mode):
        command = [sys.executable, "tools/validate_v2.py", mode]
        if mode == "full":
            command.extend(["--source", str(self.source)])
        run = subprocess.run(command, cwd=self.project, env=self.env,
                             capture_output=True, text=True, timeout=20)
        output = self.project / "validation" / ("v2-sourced" if mode == "full" else "v2")
        log = (output / "oracle.txt").read_text()
        self.assertEqual(self.poses.read_text(), '[{"id":"frozen"}]')
        self.assertFalse(list(output.rglob("stale.txt")))
        self.assertFalse(list(output.rglob("red-first.poses.json")))
        return run, output, log

    def test_standalone_oracle_has_tracked_files_and_frozen_poses(self):
        run, _, log = self.invoke("oracle")
        self.assertEqual(run.returncode, 0, log + run.stderr)
        self.assertIn("EXIT 0", log)

    def test_full_keeps_render_and_mutation_evidence_separate(self):
        run, output, log = self.invoke("full")
        self.assertEqual(run.returncode, 0, log + run.stderr)
        self.assertIn("EXIT 0", log)
        for phase, script in (("original", "run_tests"), ("body", "run_body_tests"),
                              ("mutants", "run_mutants")):
            self.assertIn(script + ".sh", (output / phase / "phase.txt").read_text())
        self.assertEqual((self.source / "layer").read_text(), "original")
        self.assertFalse((self.project / "src").exists())

    def test_present_but_untracked_sidecar_fails_the_oracle(self):
        self.git("rm", "--cached", "-q", str(self.sidecar))
        self.assertTrue(self.sidecar.is_file())
        run, _, log = self.invoke("oracle")
        self.assertNotEqual(run.returncode, 0)
        self.assertIn("untracked sidecar", log)
        self.assertIn("EXIT 1", log)
