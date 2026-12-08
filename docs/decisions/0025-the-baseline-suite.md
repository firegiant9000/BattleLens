# 0025. The baseline suite

Date: 2026-12-04. Status: accepted.

## Context

The eighth wave of the Stage 1 implementation plan (tasks S1-25 and S1-26) adds the baseline suite and closes
Stage 1. This record says what the suite plays and writes, what it decided where
`docs/STAGE1_SPEC.md` left the choice to the builder, the lines of the one run at the default size,
what those numbers do and do not show, and what the check of spec section 7 found.

## Decision

1. **The command** (`bench/suites/baseline/suite.ts`, `run.ts`; script `bench:baseline`).
   `npm run bench:baseline -- [--pairs <n>] [--results-dir <dir>] [--stamp <YYYYMMDDTHHMMSSZ>]`.
   Exit 0 means it ran. A compromised game does not fail it. Exit 1 means it could not run
   (refused before anything is played: an existing result folder, or a results root that cannot be
   created) or could not write after play (the message names the folders already written and holds the
   result lines). Exit 2 means bad arguments.
2. **The matches.** The format is `gen9randombattle`. The default is 200 pairs (`DEFAULT_PAIRS`).
   Three matches are played, in this order: `moves-first` against `random`, `oracle-max-damage`
   against `moves-first`, and `oracle-max-damage` against `random`. The first agent of each match is
   the one scored.
3. **The seeds.** Every match plays the same pairs. Pair `k` has the battle seed
   `seed4(1_000_000 + k)`. Its teams are `generateTeam(FORMAT, seed4(2_000_000 + 2k))` for `p1` and
   `seed4(2_000_000 + 2k + 1)` for `p2`, with the source `{ kind: 'generated', seed }`. The
   bootstrap seed is 20261203, the same for every match (`BOOTSTRAP_SEED`). The seeds of the agents
   come from `agentSeed` (decision 0024), salted since decision 0027.
4. **What is written.** Two folders: `<results>/player/<stamp>-baseline/` and
   `<results>/oracle/<stamp>-baseline/`. The default results folder is `bench/results/`, which is
   not git-ignored (spec 6.11 and decision 0010, point 11). Each folder holds `manifest.json`,
   `games.jsonl` (one record per line, in match order) and `summary.json` (the `PairStatistics` of
   each match of that label, in match order, with `compromisedGames` by reason and `compromisedBy`).
   A label with no match gets no folder. The manifest holds a top-level `salt` (decision 0027), the
   seeds (`battle`, `teams`) and the
   versions of `pokemon-showdown`, `@smogon/calc`, `@pkmn/client`, `@pkmn/protocol`, `@pkmn/data`,
   `@pkmn/dex` and `tsx`. `writeLabelFolder` throws, before it creates a folder, when a record's
   label differs from the folder's.
5. **Rulings made in this wave.**
   - Both label folders are checked before the manifest is built and before any game is played, so a
     refusal plays nothing. `createResultFolder` still refuses atomically; only a concurrent run can
     race the check.
   - The scored agent is the first agent of the match, and one bootstrap seed serves every match.
   - Each printed line also gives `compromisedBy`, as decision 0024 asks.
   - All matches are played first. Then the player folder is written, then the oracle folder.
   - `--pairs` must be a positive safe integer, or the exit is 2. A repeated option takes its last
     value, as in the throughput `run.ts`.
6. **No new package, no new import edge.** The suite is in `bench/`. The package import table does
   not cover `bench/`, so its imports of `agents`, `arena` and `oracle-agents` are not checked by
   it. The boundary check read 108 files at the end of the wave (105 before): the suite, its command
   line and its test.

## The run at the default size

`npm run bench:baseline -- --results-dir <a scratch folder>` at 200 pairs, from a clean tree at
`f6af151` (the manifest says `git.dirty` false), stamp `20261204T080354Z`, on Windows. The results
are not committed. An earlier run at `bf1d22f`, before the review fixes changed only how the suite
checks and writes its folders, printed the same three lines; `19b48f6` changes only the message of
a failed write. The printed lines, as printed:

```
moves-first vs random: mean pair score 0.9125, 95% interval [0.8850, 0.9400], complete pairs 200 of 200, compromised games none (agent 0, opponent 0, arena 0)
oracle-max-damage vs moves-first: mean pair score 0.8500, 95% interval [0.8125, 0.8825], complete pairs 200 of 200, compromised games none (agent 0, opponent 0, arena 0)
oracle-max-damage vs random: mean pair score 0.9800, 95% interval [0.9650, 0.9925], complete pairs 200 of 200, compromised games none (agent 0, opponent 0, arena 0)
```

The run time was not measured and is not stated.

## What the numbers do and do not show

- **Scripted agents only.** `random`, `moves-first` and `oracle-max-damage`. Nothing learns. The
  numbers describe these three drivers, not any analysis.
- **One format.** `gen9randombattle`. Nothing here is a statement about `gen9ou`,
  `gen9nationaldexag` or `gen7randombattle`.
- **The oracle rows use ground truth.** `oracle-max-damage` reads both teams. Its two rows are
  labelled `oracle` and are not a player-view result. They show how far a scripted agent with
  ground truth is ahead of scripted agents without it, in this format, and nothing more.
- **One seed scheme, 200 pairs.** The interval is a percentile bootstrap over the complete pairs
  (decision 0024). It is not a per-game interval, and it says nothing about another seed scheme.
- **No compromised game occurred at this size**, so the run does not exercise the exclusion path.
  The test with a faulty agent does (`bench/test/baseline.test.ts`). The golden list of species the
  calculator cannot build is empty for `gen9randombattle` (spec 11), so the baseline may never meet
  a calculator error.
- **Agents are reused across games** by `playMatch`. The rule that an agent keeps no state across
  `start` calls (decision 0024) is held by review. The three agents of the suite comply.

## What is enforced by code and what by review

- **By code.** The refusal of an existing folder before play; the label check of the writer; the
  exit codes; the argument checks of point 5. Tests: `bench/test/baseline.test.ts` (7 tests, at 1 or
  2 pairs).
- **By review.** That no agent keeps state across `start` calls. That `bench/` may import ground
  truth only for the oracle label. That a dataset builder drops every compromised record
  (`docs/ARCHITECTURE.md`, section 3): none exists.
- **Not detected.** A concurrent run racing the folder check (point 5).

## What was measured

- **Measured with `npm run repro` on Windows at `19b48f6`**, the last code commit (the commits
  after it change documents only): `repro: OK, 4 steps passed`, 51 test files and 961
  tests (smoke tier; 50 and 953 at `804338b`), 88 preserved files, 108 files in the boundary check
  (105 before).
- **The two new tests** besides the suite's file: the Imprison replay test in
  `packages/arena/test/replay.test.ts`, and the new test file `bench/test/baseline.test.ts`.
- **No pinned count of an existing test changed.**
- No CI run is named here: a document cannot name a run of its own commit. The pull request names
  them.

## The check of spec section 7

Each clause of section 7 was checked against the tests that exist, at `4cc99a5`: 39 clauses, 33
met, 6 partial, none unmet. The six partials were 7.1 (the boundary rows), 7.2 (the plain-data
compare), 7.3 (the Imprison re-ask), 7.3 (the Imprison replay) and two clauses of 7.5. Three were
closed by test changes in this wave (`96b74a6`, `1b5c0e5`):

- the plain-data observations are compared with `toStrictEqual` to their JSON copy (a string
  comparison would pass a `Date` or an `undefined` key);
- the Imprison refusal test inspects the re-ask (the updated request; the flagged move gone from the
  legal actions);
- the Imprison record replays.

Three remain partial, and are reported to the owner:

- **7.1.** The boundary tests cover the `agents` row as the spec words it. The `arena` and
  `oracle-agents` rows are exercised only by the test that the real repository passes.
- **7.5**, two clauses. That each game has its own generated teams, and that games differ by battle
  seed, hold by construction in `packages/arena/test/helpers.ts:44-52` and are not asserted by a
  test.

Noted, and not counted as partial:

- **7.2.** The key-name check is on the top level of an observation only.
- The suite's manifest (versions, commit) is built by `buildResultManifest`. The baseline test does
  not assert its contents.
- **7.10** is a process check, not one of the 39 clauses. `ci.yml` runs `npm run repro` and
  `nightly.yml` runs `npm run repro:full`, on `windows-latest` and `ubuntu-latest`. The pull request names the runs for
  this branch.

## Known gaps and what is open

- No license file, and no invented or downloaded team. Both are the owner's decisions (spec 3, 11).
- The known gaps of spec 11 stand.
- The four pinned log hashes of decision 0022 were produced on Windows. Linux agreement is shown
  only by a CI run of the branch.
- The baseline was run once, on one machine. No result is committed.

## Consequences

- `docs/ARCHITECTURE.md`, `docs/INFORMATION_BOUNDARIES.md`, `docs/REPRODUCING.md` and `README.md`
  are updated in the same change. Stage 1 is complete.
- A later wave that compares agents reads results from these folders or runs the suite again, and
  reports `pairs`, `compromisedGames` and `compromisedBy` beside every interval.
