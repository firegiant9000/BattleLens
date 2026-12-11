# Reproducing the results

Every command in this repository, what it runs, what a pass proves, and on which operating systems
it has been verified. "Verified in CI" means a run of the workflows in `.github/workflows/` on
GitHub's `windows-latest` and `ubuntu-latest` runners with Node 22. Anything else is marked.

The table under "Where each command has been verified" gives the state of each command and names
the CI runs behind it.

macOS is untested everywhere. Python is supported on Linux only.

## Setup

Windows (PowerShell):

```powershell
nvm install 22; nvm use 22        # nvm-windows; any other version manager works too
node --version                    # must print v22
git clone -c core.autocrlf=false https://github.com/firegiant9000/BattleLens.git battlelens
cd battlelens
npm ci
```

Linux: the same commands with any Node version manager.

- `npm ci` installs exactly what `package-lock.json` lists. After the clone it is the only step that
  needs the network. Every version is pinned without a range; do not upgrade one.
- Git settings are local to the clone. Never use `git config --global` or `--system` for this
  repository. In an existing clone: `git config --local core.autocrlf false`. The committed
  `.gitattributes` is what guarantees line endings (LF for text, no conversion at all under
  `experiments/`); the clone option only prevents a conversion during checkout on a machine whose
  global setting differs.
- Every script is a Node program. There are no shell or batch scripts to run.

## The two commands to start with

| Command | What it runs | Time |
| --- | --- | --- |
| `npm run repro` | Type-check, tests (smoke tier), preserved-file check, boundary check, then a summary table | About two minutes (the smoke tier alone took about 92 seconds at `a2fc25a`, 1617 tests in 79 files) |
| `npm run repro:historical` | Five preserved round-2 scripts, compared with their captured output | One to two minutes |

Both exit non-zero when anything fails. Neither runs the other.

## Every command

### Checks

| Command | What it runs | What a pass proves |
| --- | --- | --- |
| `npm ci`, then `git diff --exit-code package-lock.json` | Installs from the lockfile and compares the lockfile with the committed one | The pinned dependencies install on this system and the install did not change the lockfile |
| `npm run typecheck` | `tsc -p tsconfig.json` over the packages, their tests, `scripts/test` and `bench` | The code type-checks under strict TypeScript |
| `npm test` | Vitest over `packages/*/test`, `scripts/test` and `bench/test` at small sample sizes (the smoke tier) | Nothing is grossly broken: the same tests as the full tier, on fewer games. For the differential test: every mismatch found is on the known list and agreement is at least 95% |
| `npm run test:slow` | The same test files with `BATTLELENS_TIER=full`: the round-2 sample sizes (the full tier) | The system still reproduces its validated behaviour. For the differential test: at least 99.0% agreement per format, non-critical and critical hits separately, and the mismatches found are exactly the known list |
| `npm run verify:preserved` | Hashes every file under `experiments/round1`, `round2`, `round3` and compares with `experiments/MANIFEST.sha256` | No preserved file was modified, removed or added (88 files) |
| `npm run check:boundaries` | `scripts/check-boundaries.mjs` over `packages/`, `bench/` and `scripts/` | The import rules hold, no code under `packages/` uses a network interface, and no `catch` block is empty. What it cannot check is listed in decision 0011 |
| `npm run repro` | The four checks above that need no network (`typecheck`, `test`, `verify:preserved`, `check:boundaries`), each as a child process without a shell | All four pass. Every step runs even after a failure, the summary names each failing step, and the exit code is 1 if any failed |
| `npm run repro:full` | The same with the full tier in place of the smoke tier | As `npm run repro`, at full sample sizes |
| `npm run repro:selftest` | `scripts/test/repro.test.ts` alone (it is also part of `npm test`) | The runner can fail: given a step that exits 3 between two that pass, it exits 1 and names that step |
| `npm run repro:historical` | See the next section | The five round-2 scripts still print what they printed in round 2, on the pinned packages |

The smoke tier and the full tier contain the same tests. Only sample sizes differ, and the
differential test's pass rule as described above. No assertion in either tier reads a time; that
rule is kept by review, not by a program (decision 0011).

### The historical re-run

`npm run repro:historical` (`scripts/repro-historical.mjs`, decision 0016):

1. compares the installed versions of `pokemon-showdown`, `@smogon/calc`, `@pkmn/client`,
   `@pkmn/protocol`, `@pkmn/data` and `@pkmn/dex` with the versions pinned in
   `experiments/round2/package.json`, and stops with exit code 1 on any difference;
2. copies `experiments/round2` to a new temporary folder and runs there, never in place, after
   checking from the copy that each of those packages would be loaded from this repository's
   `node_modules` and not from a `node_modules` folder above the temporary directory;
3. runs `exp/a_formats.js`, `exp/b_state.js`, `exp/b6_follow.js`, `exp/g_differential.js` and
   `exp/h_observable.js` with the current Node binary, without a shell, two at a time;
4. normalises each script's output and its capture (`out_a.txt`, `out_b.txt`, `out_b6.txt`,
   `out_g1.txt`, `out_h.txt`) in the same way and compares them line by line.

The normalisation converts CRLF to LF, drops lines that are only `exit <number>`, replaces the
number before ` playouts/s` and before ` ms` with `<T>`, and trims trailing whitespace and trailing
blank lines. Only timing values are masked; the rest of a timing line is compared. A script that
does not exit 0, or one differing character, fails the command, which prints the first differing
line.

Options: `--list` prints the scripts and captures without running anything; `--only exp/a_formats.js`
runs one script; `--concurrency <n>` sets how many run at once.

What a pass does not prove: that the experiments were sound. `exp/b6_follow.js` used information a
player does not have (`docs/EXPERIMENT_LOG.md`). The re-run shows only that the scripts' behaviour
has not changed.

### Other commands

| Command | What it does | Notes |
| --- | --- | --- |
| `npm run bench:throughput` | Measures snapshot and restore time, one-turn evaluations per second, random playouts per second, and one against two worker processes. Writes `bench/results/<UTC timestamp>-throughput/` with `manifest.json`, `raw.json` and `output.txt` | Refuses to write into a folder that exists. Never part of a test. The numbers describe one machine at one commit and prove nothing about correctness (decision 0010). No result folder is committed |
| `npm run bench:baseline -- [--pairs <n>] [--salt <32 hex>] [--results-dir <dir>] [--stamp <UTC stamp>]` | Plays three matches of paired games in `gen9randombattle` (`moves-first` vs `random`, `oracle-max-damage` vs `moves-first`, `oracle-max-damage` vs `random`), 200 pairs each by default. Writes `bench/results/player/<stamp>-baseline/` and `bench/results/oracle/<stamp>-baseline/`, each with `manifest.json`, `games.jsonl` and `summary.json`, and prints one line per match. `--salt` is the 32-lowercase-hex salt of the agent seeds; without it a random salt is drawn and written to each `manifest.json` as `salt`. To reproduce a run, pass the salt from its `manifest.json` (decision 0027) | Refuses to write into a folder that exists, before it plays anything. Exit 0 means it ran (compromised games are counted, not failures), 1 means it could not run, 2 means bad arguments. Never part of a test at the default size. The oracle rows use ground truth and are not a player-view result. No result folder is committed (decision 0025). The lines of decision 0025 cannot be printed again number for number: its run came before the salted agent seeds of decision 0027, and the unsalted seeding no longer exists. Decision 0046 (item 12) records the run at `121060d`: the same three matches, every pair complete, no compromised game, each match well above 0.5 (0.9425, 0.8575 and 0.9875, against 0.9125, 0.8500 and 0.9800) |
| `npm run bench:ladder -- [--seeds tuning\|reporting] [--pairs <n>] [--matches <agent:opponent>[,...]] [--salt <32 hex>] [--results-dir <dir>] [--stamp <UTC stamp>] [--k <n>] [--score <name>] [--rule <name>]` | Plays the eleven matches of the ladder (spec 6.12): five of `max-damage` and `belief-max-damage`, 1,000 pairs each by default, and six of `look-ahead` and `oracle-look-ahead` (against `belief-max-damage`, `moves-first` and `oracle-max-damage`), 200 pairs each by default (`--pairs` sets the number for every match). It plays over the pairs of the tuning seeds (default) or the reporting seeds. Writes `bench/results/player/<stamp>-ladder-<seeds>/` and `bench/results/oracle/<stamp>-ladder-<seeds>/`, each with `manifest.json`, `games.jsonl` and `summary.json`, and prints one line per match. A match with more than 5% of its pairs incomplete is printed with its pair counts and no mean. `--matches` names a subset; an unknown name is a bad argument. `--salt` as for the baseline. `--k` (a whole number from 1), `--score` and `--rule` (names the `payoff` package knows) tune both look-ahead agents; without them they play the committed defaults, and the settings are written to `manifest.json` as `lookAhead` | Refuses to write into a folder that exists, and refuses a pair count out of range, before it plays anything. `--k`, `--score` and `--rule` are refused with `--seeds reporting`, and for a K or a name that is not known (exit 2). Exit 0 ran, 1 could not run, 2 bad arguments. Never part of a test at the default size. Start a long run from a clean tree with `--results-dir` outside the repository. The reporting seeds are for the final report only. No result folder is committed (decision 0034). A pass proves that the matches were played and counted, and that the printed rungs, hard floor and comparisons come from the summaries; a hard-floor line on tuning seeds or with `--pairs` given is marked "(tuning seeds: not the hard floor)" or "(quick look: not the hard floor)". Standard error gets a `[i/n] <match line>` line as each match finishes. The results of every match are held in memory until the end of the run and the folders are written only then: a run that dies late loses everything, and the remedy is to run it again. Reporting run 1 (decision 0046): `npm run bench:ladder -- --seeds reporting --results-dir <a folder outside the repository>`, 11 matches, 8 hours 21 minutes in one process on Windows, no compromised game, every rung beats the rung below, hard floor met (`look-ahead` against `moves-first` 0.8875, interval 0.8550 to 0.9175). The salt differs on every run, so another run gives other numbers; the manifest's `salt` reproduces a run |
| `npm run inspect -- --games <games.jsonl> --game <n> --side <p1\|p2> --decision <d> [--out <file>]` | Plays game <n> of a ladder (or baseline) `games.jsonl` again (<n> counts the file's lines from 0) and writes one JSON document: what the agent on <side> was handed at its <d>-th decision (from 1) and what it decided from: the observation, the `PlayerView`, the action, whether it took the first listed action, and what the agent's explained form returned. Works for `max-damage`, `belief-max-damage`, `look-ahead` and `oracle-look-ahead`; the agent is made from the record's own settings and the set table its datasets name | The game played again must give the record's events, result, log hash and compromise, or the command writes nothing. Exit 0 wrote the document, 1 it could not (an agent, a version or a table it does not have, a game that differs, fewer than <d> decisions), 2 bad arguments. Never part of a test at a real size (decision 0045). A pass proves that the record replays and that the document describes what the agent was handed in this replay. `--out` refuses an existing file before it plays; a file that appears between that check and the write is refused by the exclusive-create open (exit 2) and never replaced; any other failed write removes the partial file. `inspect` does not check the shape of a game record: a malformed line fails with exit 1 and a message that does not say what is wrong |
| `npm run bench:sets -- [--teams <n>] [--out <file>] [--replace]` | Builds the set table: generates the teams of the set table seeds with the simulator's own generator, counts for each species the sets its Pokémon were created with, and writes `fixtures/sets/gen9randombattle.json` (200,000 teams by default, about five minutes). Prints the id, the number of species and sets, and the file's size | Refuses to overwrite a file whose content differs unless `--replace` is given. The table is committed by design (decision 0035). Never part of a test at the default size |
| `npm run bench:beliefs -- [--games <n>] [--results-dir <dir>] [--stamp <UTC stamp>] [--salt <32 hex>]` | Plays 1,000 games by default, game 0 of each pair of the measurement seeds, `max-damage` against `max-damage`; the first side is an oracle side that, at every decision, compares what `beliefsOf` gives each opposing Pokémon with the set truth created it with. Writes `bench/results/oracle/<stamp>-beliefs/` with `manifest.json`, `games.jsonl` and `summary.json` (the cases overall and by turn, the cause of every miss, the compromised games) and prints the lines and the time taken. `--salt` as for the baseline | Refuses to write into a folder that exists, before it plays anything. Exit 0 means the games were played (compromised games are printed, not failures), 1 could not run, 2 bad arguments. Never part of a test at the default size. Start a long run from a clean tree with `--results-dir` outside the repository. Uses ground truth and is not a player-view result. No result folder is committed (decision 0037) |
| `npm run bench:look-ahead-failures -- --k <K> [--games <n>] [--results-dir <dir>] [--stamp <UTC stamp>] [--salt <32 hex>]` | Plays 300 games by default (400 for the run of decision 0043, since 300 give fewer than 6,000 decisions), game 0 of each pair of the measurement seeds, `belief-max-damage` against `belief-max-damage`; the first side also builds a payoff table of `K` samples of its beliefs at each ordinary move request and discards it. Writes `bench/results/player/<stamp>-look-ahead-failures/` with `manifest.json`, `games.jsonl` and `summary.json` (decisions, failed decisions, the failures by reason, stage and message with the first game and turn, `withinThreshold`, milliseconds per decision, compromised games) and prints the lines and the time taken. `--k` is required. `--salt` as for the baseline | A long run: about 80 minutes for 400 games at `K` 8 (decision 0043). Refuses to write into a folder that exists, before it plays anything. Exit 0 means the games were played (failures and compromised games are printed, not exit codes), 1 could not run, 2 bad arguments. Never part of a test at the default size. Start it from a clean tree with `--results-dir` outside the repository. No result folder is committed |
| `npm run docs:formats` | Writes `docs/FORMAT_SUPPORT.md` from the format registry | Run it after changing `packages/formats/src/registry.ts`; a test fails when the file and the registry differ. Never edit the file by hand |

### Python: the research replication (Linux only)

From the repository root, with Python 3.13:

```sh
python3.13 -m venv .venv
.venv/bin/python -m pip install --requirement research/ml/requirements.txt
.venv/bin/python -m pytest research/ml
.venv/bin/python research/ml/evaluator_replication.py    # prints the measured values
```

It repeats the logistic-regression part of round-2 Experiment F on the preserved data and requires
round 2's numbers: held-out log-loss 0.5661 for the 17-feature model and 0.5767 for the HP-only
model, each within 0.001, with 2,400 training games, 600 test games and 56,066 rows. It reads two
files under `experiments/round2` and writes nothing there. See `research/ml/README.md` for what the
result does and does not mean.

No npm script starts Python. Python is not part of the Windows setup, and the replication has never
been run on Windows: Windows is unsupported and untested for it.

## What CI runs

`.github/workflows/ci.yml`, on every push:

- A Node 22 job on `windows-latest` and on `ubuntu-latest`: `npm ci`; the lockfile comparison;
  `npm run typecheck`; `npm test`; `npm run verify:preserved`; `npm run check:boundaries`;
  `npm run repro:selftest`; `npm run repro`; `npm run repro:historical`; then
  `npm run verify:preserved` again, to show that the re-run wrote nothing under `experiments/`.
- A Python 3.13 job on `ubuntu-latest` only: a fresh virtual environment from
  `research/ml/requirements.txt`, a check that `pip freeze` equals that file, `pytest research/ml`,
  the script that prints the values, and a check that the working tree is unchanged afterwards.

`.github/workflows/nightly.yml` runs `npm run repro:full` on both systems: the full tier
(`npm run test:slow`) with the type-check, the preserved-file check and the boundary check, as one
command (decision 0017). GitHub starts a schedule only from the default branch. The workflow file
has been on `main` since `ed63e17`, and the schedule is set for 07:17 UTC each day. The first
scheduled run is Nightly run 47284038423 on 2026-12-04, at `ed63e17` on `main`: green on both
systems. GitHub reports it as created at 06:47:12 UTC, 30 minutes before the slot; no cause is
claimed (decision 0024). It tests `main`, not a `stage1/*` branch. The workflow also runs when it
is started by hand on a branch, and on a push that changes the workflow file itself.

No step is allowed to fail: there is no `continue-on-error`.

## Where each command has been verified

The table gives the state at commit `1152b5c`, the commit that added the historical re-run. A later
commit that changes only documents does not change it. The rows for `npm run test:slow` and
`npm run repro:full` are newer and name their own commits (decision 0017).

| Command | Windows | Linux |
| --- | --- | --- |
| `npm ci` and the unchanged lockfile | Verified in CI | Verified in CI |
| `npm run typecheck` | Verified in CI | Verified in CI |
| `npm test` | Verified in CI | Verified in CI |
| `npm run test:slow` | Verified in CI at `ed63e17` on `main` (Nightly workflow, started by the merge) | Verified in CI at `ed63e17` on `main` (Nightly workflow, started by the merge) |
| `npm run verify:preserved` | Verified in CI | Verified in CI |
| `npm run check:boundaries` | Verified in CI | Verified in CI |
| `npm run repro` | Verified in CI | Verified in CI |
| `npm run repro:selftest` | Verified in CI | Verified in CI |
| `npm run repro:full` | Verified in CI at `69fb9fd` (Nightly workflow, started by the push that changed the workflow file). Also run as one command on the development machine, on the code of `ed63e17` | Verified in CI at `69fb9fd` (Nightly workflow, started by the push that changed the workflow file) |
| `npm run repro:historical` and its unit tests | Verified in CI: all five scripts match (54, 98, 10, 11 and 33 lines compared) | Verified in CI: all five scripts match (the same line counts) |
| `npm run verify:preserved` after the historical re-run | Verified in CI: 88 files unchanged | Verified in CI: 88 files unchanged |
| `npm run bench:throughput` | Not run in CI. Its code is tested at small sizes by `npm test` | Not run in CI. Its code is tested at small sizes by `npm test` |
| `npm run bench:baseline` | Not run in CI. Its code is tested at a very small size by `npm test`. Run once at the default size on the development machine (decision 0025) | Not run in CI. Its code is tested at a very small size by `npm test` |
| `npm run bench:ladder` | Not run in CI. Its code is tested at a very small size by `npm test`. It plays eleven matches and loads the committed set table (`fixtures/sets/gen9randombattle.json`) on every run, writing its id to the manifest. Run on the tuning seeds, 1,000 pairs a match: the first two matches at `7356de7` (decision 0034) and the three of `belief-max-damage` at `0228de1` (decision 0038), on the development machine. Run on the tuning seeds, 100 pairs a match, for the six candidate scores and rules of `look-ahead` against `belief-max-damage` and `moves-first` at `d88d7c8` (decision 0044). Run on the reporting seeds, all eleven matches, once, at `121060d` on a clean tree: 8 hours 21 minutes (decision 0046) | Not run in CI. Its code is tested at a very small size by `npm test` |
| `npm run inspect` | Not run in CI. Its code is tested at a very small size by `npm test`: it plays four matches of one pair each and inspects the first decision of each of the four agents | Not run in CI. Its code is tested at a very small size by `npm test` |
| `npm run bench:sets` | The command itself is not run in CI. It builds the set table (200,000 teams, about five minutes) into `fixtures/sets/gen9randombattle.json`, which is committed (decision 0035). `bench/test/sets.test.ts` runs in the CI smoke tier (`npm test`) at a small size, and its exact-rebuild test runs only in the nightly full tier (`.github/workflows/nightly.yml`, `npm run repro:full`, 30-minute job limit) | The same tests, at the same tiers |
| `npm run bench:beliefs` | Not run in CI. Its code is tested by `bench/test/beliefs.test.ts` at 8 games in `npm test` and 100 games in the nightly full tier. Run once at the default size (1,000 games) on the development machine at `4c09515` (clean tree; decision 0037) | Not run in CI. The same tests, at the same tiers |
| `npm run bench:look-ahead-failures` | Not run in CI. Its code is tested by `bench/test/look-ahead-failures.test.ts` at small sizes. The run of record: 400 games and `K` 8 on the development machine at `79913ac` (clean tree; decision 0043): 6,503 decisions, 0 failed | Not run in CI. The same tests, at the same tiers |
| `npm run docs:formats` | Run on the development machine only | Untested. A test in `npm test` compares its output function with the committed file on both systems |
| Python replication | Unsupported and untested | Verified in CI |

The CI runs behind this table:

- CI run 47042244530 at commit `1152b5c`: both Node jobs (30 test files, 743 tests, `repro: OK, 4
  steps passed`, the historical re-run and the second preserved-file check) and the Python job
  (`4 passed`).
- Nightly run 47044485611 at commit `ed63e17`, the merge that put Stage 0 on `main`, both systems:
  the full tier as `npm run test:slow` (30 test files, 743 tests). CI run 47044485549 at the same
  commit is green in all three jobs. Between `1152b5c` and `ed63e17` only documents changed.
- `npm run repro:full` as one command on the development machine (Windows 11, Node 22), 2026-12-03,
  on the code of `ed63e17` with the Stage 1 specification and plan in the tree as untracked files:
  exit code 0, `repro: OK, 4 steps passed`; 30 test files and 743 tests at the full tier, 88
  preserved files matching, 69 files passing the boundary check. Decision 0017 records it.
- Nightly run 47053732759 at commit `69fb9fd`, the commit that made the Nightly workflow run
  `npm run repro:full`, both systems: `repro: OK, 4 steps passed`, with 30 test files and 743 tests
  at the full tier, 88 preserved files matching and 69 files passing the boundary check. The commit
  that added this entry changes documents only. A Nightly run at a later commit is named in the
  pull request that carries it, since a document cannot name a run of its own commit.
- Stage 1 wave 1 (branch `stage1/gen7-ultra`, decision 0018): measured with `npm run repro` on the
  development machine (Windows) at `92508f0`: `repro: OK, 4 steps passed`, 30 test files and 751
  tests (743 before the wave), 88 preserved files matching, 69 files passing the boundary check. At
  `05d5503`, CI run 47207050718 passed on Windows and Linux and the Nightly run 47207050177 passed
  the full tier on both systems. Later commits on the branch change the registry, its test, the
  generated table and documents; the pull request names their runs.
- Stage 1 wave 2 (branch `stage1/choose`, decision 0019): measured with `npm run repro` on the
  development machine (Windows) at `ebec9fb`: `repro: OK, 4 steps passed`, 33 test files and 762
  tests (30 and 752 at the start of the wave), 88 preserved files matching, 74 files passing the
  boundary check (69 before). No CI or Nightly run exists yet for this branch; the pull request
  names them once it is pushed.
- Stage 1 wave 3 (branch `stage1/agents-loop`, decision 0020): measured with `npm run repro` on the
  development machine (Windows) at `779c701`: `repro: OK, 4 steps passed`, 39 test files and 794
  tests (33 and 762 at the start of the wave), 88 preserved files matching, 88 files passing the
  boundary check (74 before). No pinned count in an existing test changed. No CI or Nightly run
  exists yet for this branch; the pull request names them once it is pushed.
- Stage 1 wave 4 (branch `stage1/failures`, decision 0021): measured with `npm run repro` on the
  development machine (Windows) at `0dd563f`, the last code commit (the commit that added this
  entry changes documents only): `repro: OK, 4 steps passed`, 43 test files and 859 tests (39 and
  794 at the start of the wave), 88 preserved files matching, 92 files passing the boundary check
  (88 before). No CI or Nightly run exists yet for this branch; the pull request names them once
  it is pushed.
- Stage 1 wave 5 (branch `stage1/replay`, decision 0022): measured with `npm run repro` on the
  development machine (Windows) at `c1ef15d`, the last code commit (the commit that added this
  entry changes documents only): `repro: OK, 4 steps passed`, 45 test files and 891 tests (43 and
  859 at the start of the wave), 88 preserved files matching, 95 files passing the boundary check
  (92 before). The four pinned log hashes in `determinism.test.ts` were produced on Windows; a
  Linux run had not confirmed them yet. CI run 47256852892 at commit `b9b068d` (ubuntu) later
  confirmed them. No CI or Nightly run existed for this branch; the pull request names them once it
  is pushed.
- Stage 1 wave 6 (branch `stage1/oracle`, decision 0023): measured with `npm run repro` on the
  development machine (Windows) at `8d35e07`, the last code commit (the commit that added this
  entry changes documents only): `repro: OK, 4 steps passed`, 48 test files and 918 tests (45 and
  891 at the start of the wave), 88 preserved files matching, 101 files passing the boundary check
  (95 before). No CI or Nightly run exists yet for this commit; the pull request names them once it
  is pushed.
- Stage 1 wave 7 (branch `stage1/pairs`, decision 0024): measured with `npm run repro` on the
  development machine (Windows) at `804338b`, the last code commit (the commit that added this
  entry changes documents only): `repro: OK, 4 steps passed`, 50 test files and 953 tests (48 and
  918 at the start of the wave), 88 preserved files matching, 105 files passing the boundary check
  (101 before). No CI or Nightly run exists yet for this branch; the pull request names them once
  it is pushed.
- Stage 1 wave 8 (branch `stage1/baseline`, decision 0025): measured with `npm run repro` on the
  development machine (Windows) at `19b48f6`, the last code commit (the commits after it change
  documents only): `repro: OK, 4 steps passed`, 51 test files and 961 tests (50 and
  953 at the start of the wave), 88 preserved files matching, 108 files passing the boundary check
  (105 before). The new test file is `bench/test/baseline.test.ts` (7 tests); the other new test is
  the Imprison replay test in `packages/arena/test/replay.test.ts`. No CI or Nightly run is named
  here, since a document cannot name a run of its own commit; the pull request names them.
  `npm run bench:baseline` was run once at the default size on a clean tree at `f6af151`; decision
  0025 has its lines. Its results are not committed.
- Stage 1 follow-ups (branch `stage1/followups`, decision 0026, task S1-27): 965 tests in 51 files
  at `5ac2a3c`, 108 files passing the boundary check.
- Stage 1 review fixes (branch `stage1/review-fixes`, decision 0027, task S1-28): 998 tests in 51 files,
  88 preserved files matching, 108 files passing the boundary check.
- Stage 2 wave 1 (branch `stage2/tracked-team`, decision 0030, tasks S2-03 to S2-06): measured with
  `npm run repro` on the development machine (Windows) at `4ab863a`, the last code commit: `repro: OK, 4
  steps passed`, 52 test files and 1091 tests (51 and 998 at `f49a3e1`, the start of the wave), 88
  preserved files matching, 109 files passing the boundary check (108 before). The new test file is `packages/sim-adapter/test/truth.test.ts`. The wave adds no command: its eight checks run in
  `npm test` through `packages/testkit/test/tracker.test.ts`.
- Stage 2 wave 2 (branch `stage2/tracked-effects`, decision 0031, tasks S2-07 to S2-10): measured with
  `npm run repro` on the development machine (Windows) at `dc30304`, the last code commit: `repro: OK, 4
  steps passed`, 52 test files and 1147 tests (52 and 1091 at `26762ba`, the start of the wave), 88
  preserved files matching, 109 files passing the boundary check (109 before). The wave adds no test file
  and no command: its seven checks run in `npm test` through `packages/testkit/test/tracker.test.ts`.
- Stage 2 wave 3 (branch `stage2/player-view`, decision 0032, tasks S2-11 to S2-14): measured with
  `npm run repro` on the development machine (Windows) at `38ecc47`, the last code commit: `repro: OK, 4
  steps passed`, 55 test files and 1185 tests (52 and 1147 at `dc30304`, the end of wave 2), 88
  preserved files matching, 116 files passing the boundary check (109 before). The new test files are
  `packages/testkit/test/calc-stats.test.ts`, `packages/player-view/test/request.test.ts` and
  `packages/player-view/test/view.test.ts`. The wave adds no command: they run in `npm test`.
- Stage 2 wave 4 (branch `stage2/max-damage`, decision 0034, tasks S2-15 to S2-19): measured with
  `npm run repro` from a clean tree on the development machine (Windows) at `4e5bc2e`, the last code
  commit: `repro: OK, 4 steps passed`, 60 test files and 1225 tests (55 and 1185 at `38ecc47`, the end of
  wave 3), 88 preserved files matching, 128 files passing the boundary check (116 before). The new test
  files are `packages/reasoning-agents/test/damage-rule.test.ts`, `packages/reasoning-agents/test/max-damage.test.ts`,
  `packages/reasoning-agents/test/agents.test.ts`, `bench/test/seeds.test.ts` and `bench/test/ladder.test.ts`.
  The wave adds one command, `npm run bench:ladder`, run once on the tuning seeds at `7356de7` (clean
  tree; two matches of 1,000 pairs; decision 0034 has the lines, which are not a reported result).
- Stage 2 wave 5 (branch `stage2/beliefs`, decisions 0035 to 0037, tasks S2-20 to S2-23): measured with
  `npm run repro` on the development machine (Windows) at `4c09515`, the last code commit (the working tree
  held only this wave's documents and the `package.json` line order of the two new scripts, which no
  test reads): `repro: OK, 4 steps passed`, 65 test files and 1320 tests (1319 passed, 1 skipped: the
  exact rebuild of the set table, which runs in the full tier only) against 60 and 1225 at `4e5bc2e`, the
  end of wave 4 (5 files and 95 tests more), 88 preserved files matching, 140 files passing the boundary
  check (128 before). The new test files are `packages/beliefs/test/table.test.ts`,
  `packages/beliefs/test/beliefs.test.ts`, `packages/beliefs/test/ditto-real.test.ts`,
  `bench/test/sets.test.ts` and `bench/test/beliefs.test.ts`; the new tests of existing files are one in
  `packages/core/test/errors.test.ts`, one in `packages/arena/test/compromised.test.ts` and two in
  `scripts/test/check-boundaries.test.ts`. The wave adds two commands: `npm run bench:sets` (it built the
  committed table) and `npm run bench:beliefs`, run once at 1,000 games at `4c09515` (clean tree; decision
  0037 has the numbers).
- Stage 2 wave 6 (branch `stage2/belief-max-damage`, decision 0038, tasks S2-24 and S2-25): measured with
  `npm run repro` on the development machine (Windows) at `0228de1`, the last code commit (the working tree
  held only this wave's documents): `repro: OK, 4 steps passed`, 66 test files and 1335 tests (1334 passed, 1
  skipped: the exact rebuild of the set table, which runs in the full tier only) against 65 and 1320 at the end
  of wave 5, 88 preserved files matching, 143 files passing the boundary check (140 before). The new test file
  is `packages/reasoning-agents/test/same-rule.test.ts`; the tests added to existing files are in
  `packages/reasoning-agents/test/agents.test.ts` and `bench/test/ladder.test.ts`. The wave adds no command:
  `npm run bench:ladder` gained three matches, run on the tuning seeds at `0228de1` (clean tree; 1,000 pairs a
  match; decision 0038 has the lines, which are not a reported result).
- The review fixes (branch `stage2/review-fixes`, decision 0039): measured with `npm run repro` on the
  development machine (Windows) at `fe43ab3`, the last code commit (clean tree): `repro: OK, 4 steps passed`,
  66 test files and 1348 tests (1347 passed, 1 skipped: the exact rebuild of the set table, which runs in the
  full tier only) against 66 and 1335 at the end of wave 6 (13 tests more, no new test file), 88 preserved
  files matching, 143 files passing the boundary check (unchanged). The tests added are in
  `packages/beliefs/test/beliefs.test.ts`, `packages/beliefs/test/table.test.ts`,
  `packages/player-view/test/request.test.ts`, `packages/player-view/test/view.test.ts`,
  `packages/testkit/test/tracker-check.test.ts` and `packages/tracker/test/tracker.test.ts`;
  `bench/test/ladder.test.ts` and `bench/test/sets.test.ts` changed existing tests. The fixes add no command.
- Stage 2 wave 7 (branch `stage2/rebuild`, decisions 0040 and 0041, tasks S2-26 to S2-31): measured with
  `npm run repro` on the development machine (Windows) at `03cee76`, the last code commit (clean tree):
  `repro: OK, 4 steps passed`, 69 test files and 1431 tests (1430 passed, 1 skipped: the exact rebuild
  of the set table, which runs in the full tier only) against 66 and 1348 at the end of the review fixes, 88
  preserved files matching, 150 files passing the boundary check (143 before). The new test files are
  `packages/sim-adapter/test/rebuild.test.ts`, `packages/sim-adapter/test/rebuild-fidelity.test.ts` and
  `packages/testkit/test/describe-truth.test.ts`; the tests added to existing files are in
  `packages/sim-adapter/test/truth.test.ts`, `packages/sim-adapter/test/adapter.test.ts` and
  `packages/testkit/test/tracker-check.test.ts`. The wave adds no command. At the full tier
  (`BATTLELENS_TIER=full`), the rebuild fidelity test gives 3407 positions and 3405 identical next turns, and
  `rebuild.test.ts` passes (decision 0041).
- Stage 2 wave 9 (branch `stage2/look-ahead`, tasks S2-36 to S2-41): `npm run repro` at the wave's close gives
  `repro: OK, 4 steps passed`, 78 test files and 1586 tests (1585 passed, 1 skipped) against 74 and 1527 at the
  end of wave 8, 88 preserved files matching, 169 files passing the boundary check (162 before). The new test files
  are `packages/payoff/test/choose.test.ts`,
  `packages/reasoning-agents/test/look-ahead.test.ts`, `packages/oracle-agents/test/look-ahead.test.ts` and
  `packages/oracle-agents/test/look-ahead-games.test.ts`; the tests added to existing files are in
  `packages/payoff/test/exports.test.ts`, `packages/reasoning-agents/test/agents.test.ts`,
  `bench/test/ladder.test.ts` and `scripts/test/check-boundaries.test.ts`, and, for the `trapped` volatile (decision
  0044), in `packages/payoff/test/describe.test.ts`, `packages/sim-adapter/test/rebuild.test.ts` and
  `packages/testkit/test/describe-truth.test.ts`. The failure measurement was run again after that fix (decision
  0044, item 7): 0 of 6,503 decisions failed. The wave adds no command:
  `npm run bench:ladder` gained six matches and the options `--k`, `--score` and `--rule`.
- Stage 2 wave 10 (branch `stage2/ladder`, decisions 0045 and 0046, tasks S2-42 to S2-44): `npm run repro` at
  `a2fc25a` (and again at `10afe14`, with the same counts) gives `repro: OK, 4 steps passed`, 79 test files and 1617
  tests (1616 passed, 1 skipped), the smoke tier taking about 92 seconds, 88 preserved files matching, 172 files
  passing the boundary check (169 before) against 78 files and 1586 tests at the end of wave 9. Stage 1 closed at
  51 files and 965 tests. The wave added `bench/test/inspect.test.ts` and the commands `npm run inspect` and the
  full ladder on the reporting seeds. Reporting run 1 is decision 0046: `npm run bench:ladder -- --seeds
  reporting`, 8 hours 21 minutes, hard floor met. `npm run bench:baseline` was run again at `121060d` and gave the
  three matches of decision 0025 with other numbers (see the command's row). `121060d` changed `bench/suites/inspect/run.ts` only, and the
  commits after it changed documents only.

The three verifications the specification asks for on both systems are in that CI run: `npm ci`
from the committed lockfile leaves `package-lock.json` unchanged; `npm run repro` and
`npm run repro:historical` exit zero and the runner self-test fails on its deliberately failing
step; the normalisation unit tests pass and the five historical comparisons pass with the captures
as stored.

## If something fails

- **Every test suite fails on Windows with "Cannot read properties of undefined (reading
  'config')".** The working directory has a lower-case drive letter (`c:\...`), which makes Vitest
  load itself twice. Start the command from a path with an upper-case drive letter, or run
  `npm --prefix "C:/path/to/battlelens" test`. CI is not affected.
- **Tests time out at 5,000 ms and the suite takes much longer than usual.** The machine is busy.
  Run the suite again with nothing else running before suspecting a change.
- **`npm run verify:preserved` reports a problem.** A file under `experiments/` was changed, removed
  or added. Restore it from Git (`git status experiments` shows what changed). Never regenerate the
  manifest.
- **`npm run repro:historical` reports a version difference.** `node_modules` does not match the
  lockfile. Run `npm ci`.
- **`npm run repro:historical` reports a differing line.** That is a finding, not noise: the
  normalisation masks timing values only. Do not add a rule to make it pass.
