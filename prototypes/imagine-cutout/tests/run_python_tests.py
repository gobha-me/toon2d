#!/usr/bin/env python3
"""Run every Python control with private temporary/XDG state and no display.

This command runs unittest discovery only. It does not replace the separately
guarded rendered acceptance and planted-mutant gates documented in README.md.
"""
import argparse
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile


DISCOVER = """
import signal
import sys
import unittest
# Unwind fixture cleanup, including Xvfb sessions outside this process group.
signal.signal(signal.SIGTERM, signal.default_int_handler)
suite = unittest.defaultTestLoader.discover(sys.argv[1], pattern="test_*.py")
if suite.countTestCases() == 0:
    print("No Python controls discovered", file=sys.stderr)
    raise SystemExit(2)
result = unittest.TextTestRunner(verbosity=2).run(suite)
raise SystemExit(0 if result.wasSuccessful() else 1)
"""


def discover(tests, env):
    # Keep the discovery process and its helpers together. A signal sent to
    # the wrapper alone must stop discovery before TemporaryDirectory exits.
    cancelled = None

    def request_stop(signum, _frame):
        nonlocal cancelled
        cancelled = signum

    previous = {sig: signal.signal(sig, request_stop)
                for sig in (signal.SIGINT, signal.SIGTERM)}
    try:
        with subprocess.Popen([sys.executable, "-c", DISCOVER, str(tests)],
                              cwd=tests.parents[2], env=env, start_new_session=True) as child:
            while cancelled is None:
                try:
                    status = child.wait(timeout=0.1)
                    return status if cancelled is None else 128 + cancelled
                except subprocess.TimeoutExpired:
                    continue
            try:
                os.killpg(child.pid, signal.SIGTERM)
                child.wait(timeout=3)
            except subprocess.TimeoutExpired:
                os.killpg(child.pid, signal.SIGKILL)
                child.wait()
            except ProcessLookupError:
                child.wait()
            return 128 + cancelled
    finally:
        for sig, handler in previous.items():
            signal.signal(sig, handler)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--temp-root", type=Path,
                        help="existing parent for private scratch (default: platform temporary directory)")
    args = parser.parse_args()
    tests = Path(__file__).resolve().parent
    with tempfile.TemporaryDirectory(prefix="imagine-python-", dir=args.temp_root) as temporary:
        scratch = Path(temporary).resolve()
        env = dict(os.environ)
        env.pop("DISPLAY", None)
        env["TMPDIR"] = str(scratch)
        env["TMP"] = str(scratch)
        env["TEMP"] = str(scratch)
        for variable, dirname in (("XDG_DATA_HOME", "data"), ("XDG_CONFIG_HOME", "config"),
                                  ("XDG_CACHE_HOME", "cache")):
            directory = scratch / dirname
            directory.mkdir()
            env[variable] = str(directory)
        env.update(PYTHONDONTWRITEBYTECODE="1", OMP_NUM_THREADS="2",
                   OPENBLAS_NUM_THREADS="2", LP_NUM_THREADS="2", MAKEFLAGS="-j2")
        return discover(tests, env)


if __name__ == "__main__":
    raise SystemExit(main())
