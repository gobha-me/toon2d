# Local Python and rendering gates

From the repository root, use an existing Python with NumPy and Pillow:

```sh
python3 prototypes/imagine-cutout/tests/run_python_tests.py
```

Use `--temp-root DIR` to select an existing scratch parent. The command
discovers every `test_*.py`, with
no exclusions, fails if no tests were discovered, and propagates test failures.
It supplies a private
`TMPDIR` before driver imports, private XDG directories, a two-worker cap and
no inherited `DISPLAY`. SIGTERM and Ctrl+C stop discovery before the runner
removes its scratch directory. It can be
called from any working directory using the script's absolute path.

The lifecycle controls require Bash, Xvfb and at least 5 GiB free. They
start their own X server. Since #47 their lightweight fixtures supply a fixed
daytime clock. Real rendering still observes the 23:55–03:00 America/New_York
quiet hours. The PNG controls create tiny captures without Godot or artwork.

On every pull request and push to `master`, the `test-and-lint` job runs this
same discovery command with the runner's temporary directory as `--temp-root`.
The harness lifecycle tests require a working Xvfb. Discovery also covers
source provenance and mutant runner controls. Run the rendered and live
mutation gates separately as described below.

Run the rendered gates only in a disposable checkout. The all-mutants wrapper
writes tracked char2 reports inside its checkout even with a private `TMPDIR`.
Use a clean committed revision, a private scratch parent and the shared
mutation lock. These examples assume a configured agent desktop with
`heavy-run`, `agent-mutate`, Xvfb and Godot. Keep the scratch path for review.

```sh
(
  set -eu
  TMPDIR=$(mktemp -d)
  export TMPDIR TEST_PYTHON=python3
  printf 'Review reports in %s\n' "$TMPDIR"
  git clone --quiet --no-local --no-checkout . "$TMPDIR/render"
  git -C "$TMPDIR/render" checkout --quiet --detach "$(git rev-parse HEAD)"
  cd "$TMPDIR/render"
  tests=prototypes/imagine-cutout/tests
  "$tests/run_tests.sh" --output "$TMPDIR/legacy.json"
  "$tests/run_body_tests.sh" --character char2 --output "$TMPDIR/body.json"
  flock -n -E 75 "/coord/mutation-${HOSTNAME}.lock" "$tests/run_mutants.sh" --character char2
)
```

The final command takes the same per-desktop mutation lock as `agent-mutate`.
Exit 75 indicates a busy lock. The renderer invokes `heavy-run` for each
Godot import and render. Wrapping it in a second `heavy-run` or `agent-mutate`
would make the inner guard wait for its own desktop lock.

These wrappers own an offscreen Xvfb display and disposable project copies.
Each rendering phase runs sequentially with two workers.
Godot's display-less mode alone cannot supply the framebuffer
readbacks required by these raster checks. Preserve every failure and refusal;
do not substitute cached images, relax tolerances or retry to obtain green.
Public trenchcoat mutation reports missing raw Segments exports as an explicit
skip for overlap mutant c; that skip is never a kill. See [the frozen rules](../TESTS.md).

The distinct provenance-only fixture mutants can be run without Godot or Xvfb:

```sh
TMPDIR="$CODEX_BURN_WORK/tmp" HEAVY_WAIT=1 agent-mutate python3 prototypes/imagine-cutout/tests/run_imagine_mutants.py --fixture --output "$CODEX_BURN_WORK/tmp/provenance-mutants.json"
```

That command requires a green baseline and twelve specific source/sidecar
rejections. Its fixture is explicitly **not rig acceptance** and does not replace
the four real rendered char2 body mutants. A busy heavy guard is a deferral,
not a passing run.

The new PNG-file controls also have a small, reproducible sensitivity check:

```sh
HEAVY_WAIT=1 agent-mutate python3 prototypes/imagine-cutout/tests/check_image_oracle_mutants.py --temp-root "$CODEX_BURN_WORK/tmp" --output "$CODEX_BURN_WORK/tmp/oracle-sensitivity.json"
```

It requires the ten controls to pass before making disposable copies of the
Python image oracle. Each copy changes one frozen rule: allow one gap, reject
alpha 128, narrow the colour tolerance from three to two, or allow an empty
non-root stencil. All four must produce assertion failures; import errors do
not count as kills. These four selected controls are not an exhaustive mutation
score, a configured percentage gate, or evidence about live Godot rendering.
