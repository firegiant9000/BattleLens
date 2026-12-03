# research/ml: replication of the round-2 evaluator

One Python script and its test. The script repeats the logistic-regression part of round 2's
Experiment F (`experiments/round2/exp/f_train.py`) on the preserved data and the test requires the
numbers round 2 reported.

**Linux only.** Python is not part of the Windows setup. This folder has never been run on Windows:
Windows is unsupported and untested.

## What it shows, and what it does not

Round 2 asked whether a small model predicts the winner of a Gen 9 Random Battle game better than
remaining HP does. On 600 held-out games the 17-feature logistic model had a log-loss of 0.5661 and
the model that sees only total HP and the number of Pokémon left had 0.5767. The test here requires
both values within 0.001, with 2,400 training games, 600 test games and 56,066 rows.

On round 2's shifted sample (800 games played with more random moves) the order is the other way
round: 0.6000 for the 17-feature model and 0.5961 for the HP-only model. The test checks those two
values as well. They are in round 2's captured output, `experiments/round2/out_f_train.txt`.

Read the result with these limits in mind:

- **The features are oracle features.** Round 2 computed them from the full simulator state,
  including what the opposing player could not see. A model fitted to them is not something a
  player-view analysis can use.
- **The games came from historical code.** `exp/f_gen_data.js` played them with the agents in
  round 2's `lib/agents.js`, which has known defects (`docs/EXPERIMENT_LOG.md`). The data is
  preserved as it was, not regenerated.
- A reproduced number is a reproduced number. It is not evidence that the evaluator is good.

What was left out of the original script: the gradient-boosted model, the per-phase AUC, the
calibration table, the weight table, the bootstrap interval, and the model file it wrote.

## Isolation rules

1. Nothing under `packages/`, `bench/` or `scripts/` imports from `research/`. The boundary check
   (`npm run check:boundaries`) enforces it for relative imports.
2. Code here reads `experiments/round2/data_f_main.csv` and `data_f_shift.csv` and nothing else under
   `experiments/`. It never writes there. The test compares both files with their lines in
   `experiments/MANIFEST.sha256` before and after the run, and requires that no file appeared in
   `experiments/round2/`.
3. Nothing here writes a model, a weight file or a dataset. `models/registry.json` stays `[]`. A
   model enters the registry only through a promotion rule, and Stage 0 has none.
4. Nothing here downloads data, teams, replays or weights. The only network use is installing the
   pinned packages.
5. No training beyond this replication. No neural network. No GPU.
6. `requirements.txt` holds exact versions, frozen from the environment in which the test passed.
   Do not loosen or upgrade a pin.

## Running it (Linux, Python 3.13)

From the repository root:

    python3.13 -m venv .venv
    .venv/bin/python -m pip install --requirement research/ml/requirements.txt
    .venv/bin/python -m pytest research/ml

To print the numbers:

    .venv/bin/python research/ml/evaluator_replication.py

`.venv/`, `__pycache__/` and `.pytest_cache/` are ignored by Git. CI runs the same three commands in
a job of its own on `ubuntu-latest`, from a fresh virtual environment, and also requires that
`pip freeze` in that environment equals `requirements.txt`.
