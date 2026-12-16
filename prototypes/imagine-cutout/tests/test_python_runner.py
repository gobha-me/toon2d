"""Exercise the local discovery command as a real child process."""
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest


class PythonRunnerControls(unittest.TestCase):
    def setUp(self):
        self.scratch = tempfile.TemporaryDirectory(dir=os.environ["TMPDIR"])
        self.addCleanup(self.scratch.cleanup)
        self.root = Path(self.scratch.name)
        self.tests = self.root / "repository/prototypes/imagine-cutout/tests"
        self.tests.mkdir(parents=True)
        self.runner = self.tests / "run_python_tests.py"
        shutil.copy2(Path(__file__).with_name("run_python_tests.py"), self.runner)

    def invoke(self):
        env = dict(os.environ)
        env.update(DISPLAY=":unused-parent-display", TMPDIR=str(self.root / "missing-parent-temp"))
        return subprocess.run([sys.executable, str(self.runner), "--temp-root", str(self.root)],
                              cwd=self.root, env=env, text=True, capture_output=True, check=False)

    def test_discovers_all_controls_without_inheriting_display_or_temp_state(self):
        audit = self.root / "audit.json"
        (self.tests / "test_environment.py").write_text(
            "import json, os, pathlib, unittest\n"
            "class EnvironmentControl(unittest.TestCase):\n"
            "    def test_environment(self):\n"
            "        values = {name: os.environ.get(name) for name in "
            "['DISPLAY', 'TMPDIR', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', "
            "'OMP_NUM_THREADS', 'OPENBLAS_NUM_THREADS', 'LP_NUM_THREADS', 'MAKEFLAGS']}\n"
            "        values['cwd'] = str(pathlib.Path.cwd())\n"
            f"        pathlib.Path({str(audit)!r}).write_text(json.dumps(values))\n")
        (self.tests / "test_second.py").write_text(
            "import unittest\nclass SecondControl(unittest.TestCase):\n"
            "    def test_discovered(self):\n        self.assertTrue(True)\n")
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Ran 2 tests", result.stderr)
        data = json.loads(audit.read_text())
        self.assertIsNone(data["DISPLAY"])
        private = Path(data["TMPDIR"])
        self.assertEqual(private.parent, self.root)
        self.assertFalse(private.exists(), "private scratch must be cleaned after success")
        for name in ("XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME"):
            self.assertTrue(Path(data[name]).is_relative_to(private))
        for name in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "LP_NUM_THREADS"):
            self.assertEqual(data[name], "2")
        self.assertEqual(data["MAKEFLAGS"], "-j2")
        self.assertEqual(Path(data["cwd"]), self.root / "repository")
        self.assertFalse(list(self.root.glob("imagine-python-*")))

    def test_failing_control_propagates_nonzero_exit_and_cleans_scratch(self):
        (self.tests / "test_red.py").write_text(
            "import unittest\nclass RedControl(unittest.TestCase):\n"
            "    def test_failure(self):\n"
            "        self.assertEqual(1, 2, 'intentional runner red control')\n")
        result = self.invoke()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("intentional runner red control", result.stderr)
        self.assertIn("FAILED (failures=1)", result.stderr)
        self.assertFalse(list(self.root.glob("imagine-python-*")))

    def test_sigterm_reaps_discovery_before_removing_scratch(self):
        ready = self.root / "ready.json"
        (self.tests / "test_wait.py").write_text(
            "import json, os, pathlib, time, unittest\n"
            "class WaitControl(unittest.TestCase):\n"
            "    def test_wait(self):\n"
            f"        ready = pathlib.Path({str(ready)!r})\n"
            "        tmp = ready.with_suffix('.tmp')\n"
            "        tmp.write_text(json.dumps([os.getpid(), os.environ['TMPDIR']]))\n"
            "        tmp.replace(ready)\n"
            "        time.sleep(30)\n")
        with subprocess.Popen([sys.executable, str(self.runner), "--temp-root", str(self.root)],
                              cwd=self.root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as proc:
            pid = None
            try:
                deadline = time.monotonic() + 8
                while not ready.exists() and proc.poll() is None and time.monotonic() < deadline:
                    time.sleep(0.02)
                self.assertTrue(ready.exists(), "discovery never started")
                pid, scratch = json.loads(ready.read_text())
                self.assertTrue(Path(scratch).is_dir())
                proc.terminate()  # The runner alone receives SIGTERM.
                self.assertIn(proc.wait(timeout=8), (-signal.SIGTERM, 128 + signal.SIGTERM))
                with self.assertRaises(ProcessLookupError):
                    os.kill(pid, 0)
                pid = None
                self.assertFalse(Path(scratch).exists())
            finally:
                if proc.poll() is None:
                    proc.kill()
                if pid is not None:
                    try:
                        os.kill(pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass

    def test_sigterm_unwinds_a_fixture_with_a_separate_session(self):
        ready = self.root / "session-ready"
        cleaned = self.root / "session-cleaned"
        # Mirror the Xvfb lifecycle fixture. The helper also exits on pipe EOF
        # so a broken runner cannot leave a live helper after this test.
        (self.tests / "test_session.py").write_text(
            "import pathlib, subprocess, sys, time, unittest\n"
            "class SessionControl(unittest.TestCase):\n"
            "    def test_session(self):\n"
            "        helper = subprocess.Popen([sys.executable, '-c', 'import sys; sys.stdin.read()'],\n"
            "                                  stdin=subprocess.PIPE, start_new_session=True)\n"
            "        try:\n"
            f"            pathlib.Path({str(ready)!r}).touch()\n"
            "            time.sleep(30)\n"
            "        finally:\n"
            "            helper.stdin.close()\n"
            "            helper.wait(timeout=2)\n"
            f"            pathlib.Path({str(cleaned)!r}).touch()\n")
        with subprocess.Popen([sys.executable, str(self.runner), "--temp-root", str(self.root)],
                              cwd=self.root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as proc:
            try:
                deadline = time.monotonic() + 8
                while not ready.exists() and proc.poll() is None and time.monotonic() < deadline:
                    time.sleep(0.02)
                self.assertTrue(ready.exists(), "session fixture never started")
                proc.terminate()
                self.assertEqual(proc.wait(timeout=8), 128 + signal.SIGTERM)
                self.assertTrue(cleaned.exists(), "fixture cleanup did not run")
                self.assertFalse(list(self.root.glob("imagine-python-*")))
            finally:
                if proc.poll() is None:
                    proc.kill()

    def test_cancellation_during_the_last_control_cannot_report_success(self):
        (self.tests / "test_last.py").write_text(
            "import os, signal, unittest\n"
            "class LastControl(unittest.TestCase):\n"
            "    def test_last(self):\n"
            "        os.kill(os.getppid(), signal.SIGTERM)\n")
        result = self.invoke()
        self.assertEqual(result.returncode, 128 + signal.SIGTERM)
        self.assertFalse(list(self.root.glob("imagine-python-*")))

    def test_empty_discovery_is_not_a_passing_gate(self):
        result = self.invoke()
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assertIn("No Python controls discovered", result.stderr)
        self.assertFalse(list(self.root.glob("imagine-python-*")))


if __name__ == "__main__":
    unittest.main(verbosity=2)
