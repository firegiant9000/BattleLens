# 0010. The throughput benchmark

Date: 2026-12-02. Status: accepted.

## Context

S0-12 asks for `bench/suites/throughput`, measuring snapshot and restore time, one-turn evaluations
per second, random playouts per second, and one versus two worker processes, and writing
`bench/results/<UTC timestamp>-throughput/` with raw output and a manifest. The criterion is that it
refuses to write into an existing folder, is never part of `npm test`, and that no timing assertion
exists anywhere. The handoff says to port only the throughput measurements (C2 to C4) of round 2's
`exp/c_search_perf.js`. That script measured an evaluation through `lib/search.js`, which is historical
and must not be ported or imitated, and it used worker threads. So the unit of an evaluation, the
positions, the form of the workers and the content of the result folder are decided here.

## Decision

1. **Positions.** Measurements that need a position use mid-game positions reached by seeded random
   play: 5 to 16 decisions into a game, kept when the battle has not ended and both sides have a legal
   action. They are held as snapshot strings. Two formats are measured: `gen9ou` on the two OU fixture
   teams, as round 2 did, and `gen9randombattle` on teams from its own generator, because it is the
   level 1 target. Round 2 kept only positions with three moves and three switches on each side; that
   filter served its search experiment and is not carried over.
2. **Snapshot and restore** are timed separately, each as the total of a fixed number of calls on
   each position, and reported as a mean per call with the snapshot's length.
3. **A one-turn evaluation** is exactly: restore the position from its string, reseed the battle,
   submit one joint action, read the battle's status. There is no scoring function. Every joint legal
   action of a position (ground truth, `view: 'omniscient'`) is run with a fixed list of seeds. This is
   the cost a search would pay per node before it looks at the result; it is not a search and scores
   nothing.
4. **A random playout** is `randomPlayout` from `testkit`, the driver the tests use.
5. **Workers are processes.** The handoff says worker processes; round 2 used threads. A fixed list
   of seeded playouts is divided among one and then two child processes started with
   `node --import tsx`, without a shell. The time reported runs from before the first process is
   started until the last has ended, so it includes start-up, as round 2's figure did; each worker's
   own measuring time is in the raw output. The split changes no result: the same seeds give the same
   decisions and turns however they are divided, and a test checks that.
6. **Fixed work, not fixed time.** Every measurement does a fixed amount of work and records how long
   it took. Round 2's C2 ran for four seconds and counted. Fixed work makes two result folders
   comparable line by line and lets the tests run the same code at a size of a few iterations.
7. **Failures are counted, never hidden.** Each measuring function returns `{ record, errors }`. An
   evaluation or playout that throws, and a worker that ends badly or prints something unreadable, is
   an entry in `errors`, is counted as failed, and adds nothing to the other counts. A measurement
   with a failure prints `n/a` in place of its rate, because the time then covers work that is not in
   the count. The command exits non-zero when there is any error, after writing the result, so the
   evidence is kept.
8. **The result folder** is `bench/results/<YYYYMMDD>T<HHMMSS>Z-throughput/` in UTC, a form Windows
   accepts in a file name. It holds `manifest.json` (from `buildResultManifest`: command, seeds,
   commit, operating system, processor, Node and package versions), `raw.json` (every number
   measured) and `output.txt` (the summary that was printed). The manifest is built before the folder
   is created, so its `dirty` flag describes the tree that was measured. For the same reason it names
   the seeds of every game that may be tried when positions are looked for
   (`positionGameCandidates-<format>`); how many were tried is `gamesTried` in `raw.json`.
9. **Refusing an existing folder.** The folder is created before anything is measured, with a
   non-recursive `mkdir`: if anything is already at that path the run stops with an error and exits
   non-zero. Each file is written with the flag that fails if the file exists. Nothing is ever
   deleted, emptied or reused. Two runs in the same second therefore cannot both succeed.
10. **Not part of `npm test`, and no time in any assertion.** `npm run bench:throughput` is the only
    way the benchmark runs at its measuring sizes. `bench/test/` is part of `npm test`: it runs the
    suite's functions at sizes of a few iterations and checks counts, file names, the refusal and
    `errors`. No assertion there reads a field that holds a time or a rate. This keeps the suite
    working on both systems without making a test depend on how fast a machine is.
11. **Result folders are not ignored by Git.** Whether a result is committed is the owner's choice for
    each run. An uncommitted result folder makes the next run's manifest say `dirty`.

## Consequences

- The numbers describe one machine at one commit. They are for comparing a change against its base
  on the same machine, not for comparing machines.
- An evaluation here is cheaper than round 2's, which also resolved forced switches and scored the
  position. The two rates are not comparable.
- `bench/` may use ground truth and imports `core`, `sim-adapter` and `testkit` only; the boundary
  check (decision 0011) fails on a direct import of `pokemon-showdown`, `@smogon/calc` or `@pkmn/*`.
- CI does not run the benchmark. Its code is exercised there by `bench/test/` only.
