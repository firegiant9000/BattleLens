# 0012. Research isolation and the evaluator replication

Date: 2026-12-02. Status: accepted.

## Context

The project has an application track and a research track on one core, and research output must not
reach a user-facing recommendation before it passes a promotion rule. For Stage 0 the handoff reduces
that to: keep `research/` isolated and create an empty model registry. S0-14 adds one replication in
`research/ml`: a copy of round 2's evaluator training script (`experiments/round2/exp/f_train.py`)
adapted to read the two preserved data files read-only, with a pytest, exact Python pins and a
Linux-only CI job. The criterion is the held-out log-loss of the 17-feature logistic model, 0.5661
within 0.001, and of the HP-only model, 0.5767 within 0.001, with 2,400 training games, 600 test
games and 56,066 rows. A reference implementation was supplied, verified on Linux only. The handoff
does not say what isolation consists of in files and checks, how much of the original script the copy
keeps, or what "read-only" is checked by.

## Decision

1. **Isolation is three rules.**
   - Nothing under `packages/`, `bench/` or `scripts/` imports from `research/`. The boundary check
     already fails on a relative import that leads there (decision 0011).
   - `research/` holds no trained artifact, and `models/registry.json` is `[]`. Stage 0 has no
     promotion rule, so nothing can enter the registry.
   - Code under `research/` reads the preserved experiments only where a task says so, never writes
     there, and downloads nothing.
2. **The copy keeps the two logistic models and drops the rest.** The criterion names the 17-feature
   model and the HP-only model. The gradient-boosted model, the per-phase AUC, the calibration table,
   the weight table and the bootstrap interval are not carried over: the handoff allows no training
   beyond the replication, and none of them is part of its criterion. The original also wrote
   `model_f_logistic.json` beside itself; the copy writes nothing. The split (games below 2400 for
   training), the augmentation (each position also from the other side, features negated and label
   flipped) and the model settings (`fit_intercept=False`, `C=1.0`, `max_iter=2000`) are the
   original's.
3. **Both data files are read, and the shifted values are tested too.** The task says the copy reads
   `data_f_main.csv` and `data_f_shift.csv`; the reference read only the first. The copy scores both
   models on the shifted sample as the original did, and the test requires the values of
   `experiments/round2/out_f_train.txt` within 0.001 (0.6000 and 0.5961), together with that file's
   counts (44,944 and 11,122 positions; 800 shifted games, 22,767 positions). This is more than the
   criterion asks. It is there because a file that is read and never checked could change silently.
4. **"Read-only" is tested, not only intended.** The test compares the SHA-256 of both data files with
   their lines in `experiments/MANIFEST.sha256` before and after the run, so the replication is known
   to have run on the preserved bytes, and it requires the list of files under `experiments/round2/`
   to be the same afterwards. The CI job then requires `git status` to report nothing.
5. **The CI job proves the pins are the whole environment.** A job of its own on `ubuntu-latest`,
   Python 3.13: a new virtual environment, `pip install` from `requirements.txt`, then
   `pip freeze | diff - requirements.txt`, then pytest. The comparison fails if a pinned package pulls
   in something the file does not list. There is no Windows Python job.
6. **No npm script starts Python.** The replication is run with the three commands in
   `research/ml/README.md`. `npm run repro` stays a Node-only command that works on Windows.
7. **Nothing on the Node side reads `models/registry.json`.** No package uses a model in Stage 0, so
   there is no reader to write and no test of one.

## Consequences

- The replication's evidence is the Linux CI job alone. It was not run on the Windows development
  machine: Python 3.13 and the pinned packages are not installed there, and Windows Python is
  unsupported.
- The features in the data are oracle features, computed by round 2 from the full simulator state,
  and the games were played by round 2's historical agents. The replication reproduces round 2's
  numbers; it does not validate the evaluator. `research/ml/README.md` says so.
- A change of a pin, of the scikit-learn solver defaults or of a data file shows as a failed test, not
  as a slightly different number.
- If the freeze comparison fails without a change in this repository, a pinned package has gained a
  dependency on the index. That is a finding to bring to the owner, not a line to add quietly.
