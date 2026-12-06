# 0024. Paired matches and pair statistics

Date: 2026-12-04. Status: accepted.

## Context

The seventh wave of the Stage 1 implementation plan (tasks S1-23 and S1-24) plays a match as pairs of games
and scores an agent over the pairs. This record says what the wave built, what it decided where
`docs/STAGE1_SPEC.md` section 6.10 left the choice to the builder, what the new checks refuse, what
the interval does not show, and how the Nightly schedule stands. It also closes an item that has
been open since decision 0017.

## Decision

1. **The pair** (`packages/arena/src/match.ts`). A pair is one battle seed and one pair of teams,
   played twice. In game 0 agent A is `p1` and agent B is `p2`; in game 1 B is `p1` and A is `p2`.
   Both games use the pair's `seed` and `teams`, so each team stays on its side. `MatchPair` is
   `{ seed, teams }`. `PlayMatchOptions` is `{ format, agents: [a, b], pairs, provenance }`. The
   caller chooses the seeds. `pair: { index, game }` is written into each record, where `index` is
   the position of the pair in `pairs`.
2. **The record order.** `playMatch` returns two records per pair, in order: pair 0 game 0, pair 0
   game 1, pair 1 game 0, and so on. An empty `pairs` gives `[]`. There is no `catch`: a
   configuration error of `playGame` propagates and no record is returned.
3. **Two agents with the same id are refused.** `playMatch` throws a plain `Error` before any game
   when `a.info.id === b.info.id`, because `pairStatistics` tells the two agents apart by id.
4. **The agent-seed rule** (`agentSeed(seed, side, game)`). **Superseded by decision 0027.** The
   new rule is the first 4 bytes (big-endian) of SHA-256 over
   `${salt}:${battleSeed.join(',')}:${side}:${game}`, with a required 128-bit salt. What follows
   is the rule as first built. The arena gives each side of each game
   its own seed, and the record stores it as `agents.<side>.seed`. The code was exact:

   ```ts
   let h = 0;
   for (const v of seed) h = (Math.imul(h, 31) + v) >>> 0;
   return (Math.imul(h, 4) + (side === 'p2' ? 1 : 0) + 2 * game) >>> 0;
   ```

   - The result is a 32-bit unsigned integer.
   - The four seeds of one pair differ: they differ in the low two bits (`p1` game 0 adds 0, `p2`
     game 0 adds 1, `p1` game 1 adds 2, `p2` game 1 adds 3).
   - It does **not** promise that seeds differ across pairs. Two battle seeds whose `h` agree
     modulo 2^30 give the same agent seeds. Nothing in the arena or the statistic needs otherwise,
     and the caller who wants distinct agent seeds across pairs chooses battle seeds that give them.
5. **The statistic** (`packages/arena/src/statistics.ts`). `pairStatistics(records, { agent,
   bootstrapSeed })` returns `PairStatistics` for `agent` against the one other agent in the
   records: `agent`, `opponent`, `pairs` (`played`, `complete`, `incomplete`), `compromisedGames`,
   `compromisedBy`, `meanPairScore`, `interval` and `pairScores`.
   - The game score of the agent is taken from the side it actually played (`record.agents.p1.id`
     says who was `p1`): a win is 1, a tie 0.5, a loss 0. The pair score is the mean of its two
     game scores.
   - A pair is complete when neither game is compromised. An incomplete pair is counted and left
     out of the mean, the interval and `pairScores`. `compromisedGames` counts games by reason, so
     a pair with both games compromised adds 2 games and 1 incomplete pair.
   - `compromisedBy` is `{ agent, opponent, arena }`: the compromised games by whose side it was.
     `compromised.side` is mapped through the record's agent id, and `side: null` counts as
     `arena`. It sums to the total of `compromisedGames`. It goes beyond spec 6.10's "by reason"
     without contradicting it (a controller ruling in this wave).
   - With no complete pair, `meanPairScore` and `interval` are `null`. They are never 0 or 0.5.
6. **The bootstrap rule.** With `n` complete pairs and `random = mulberry32(bootstrapSeed)`, each
   of 10,000 resamples draws `n` pair scores at index `Math.floor(random() * n)` and takes their
   mean. The complete pairs are resampled in ascending pair index, so the interval does not depend
   on the order of the records (decision 0027). The means are sorted numerically, ascending. `low` is the value at index 249 and `high`
   the value at index 9749. The interval is `{ level: 0.95, low, high, resamples: 10000, seed }`
   and `seed` is the `bootstrapSeed` that was given. `pairScores` counts the complete pairs at
   0, 0.25, 0.5, 0.75 and 1. A test pins the two indexes by an independent recomputation, with the
   fixed bootstrap seed 693, chosen so that indexes 250 and 9750 would give different values.
7. **What `pairStatistics` refuses.** Every refusal is a `TypeError`, and all are checked before
   anything is computed, so no partial result exists. It throws when:
   - `bootstrapSeed` is not an integer from 0 to 4294967295 (a review finding in this wave).
     `mulberry32` reduces its seed with `|0`, so a larger integer would report a seed that is not
     the stream the draws came from;
   - the records do not all have the same `format`;
   - an agent id does not have the same `kind`, `version`, `settings` and `datasets` in every
     record (the per-game seed is not compared; a controller ruling in this wave);
   - a record has `pair: null`;
   - the records name more than two agent ids, only one id, or `agent` is not one of the ids (so
     an empty list throws);
   - a pair index does not have exactly one game 0 and one game 1 (one game, three games, or two
     records of game 0);
   - the two games of a pair do not have the same two distinct agent ids on opposite sides;
   - the two games of a pair differ in format, seed or teams (a controller ruling in this wave,
     compared as JSON text);
   - a game that is not compromised is not `ended` with a winner `p1`, `p2` or `tie` (a controller
     ruling in this wave). Otherwise an unfinished game would be scored as a loss or a tie.
8. **Mixed matches (review focus 5).** Two matches given together with the same pair indexes give
   four records for one index, so the check throws. A game taken from another match, with a
   different seed or teams, throws too.
   - **What it cannot see.** The records of two runs with the same two agents, the same format,
     the same agent versions and settings, and pair indexes that do not overlap still look like one
     match, and the statistic is then over both. A different format or different agent
     version, settings, kind or datasets is refused (point 7). `provenance` (commit, dirty flag,
     node, os, package versions) and `label` are not compared, so a caller may pool runs at
     different commits; that is unchecked.
   - **Key order.** The seed and teams are compared as JSON text, so key order matters. Records
     written by `playGame`, and read back from JSON, keep one key order. A record built by hand with
     another order gives a false `TypeError`; that fails loud and never gives a wrong number.
9. **Exports.** The `arena` index adds `playMatch`, `agentSeed`, `pairStatistics` and the types
   `MatchPair`, `PlayMatchOptions` and `PairStatistics`. There is no new package and no new import
   edge: `statistics.ts` imports `mulberry32` from `core` and `./record.js`; `match.ts` imports
   `./game.js`, and types from `./oracle.js`, `./record.js` and `core`. The boundary rows are
   unchanged.

## What the interval does not show

- **It is zero-width when every complete pair has the same score.** If every pair is won, the
  interval is `[1, 1]`. That does not mean the true score is certain; it means the resamples have
  nothing to vary.
- **It is coarse with few pairs.** The resample means fall on a grid of multiples of `0.25 / n`, so
  the bounds hardly move with the seed. In trial runs while the tests were written (not kept), 6
  and 10 pairs with varied scores gave the same interval for 20 seeds; the committed test that two
  seeds give different intervals uses 45 pairs.
- **It covers complete pairs only.** It is a percentile bootstrap of the pair scores of the complete
  pairs. Incomplete pairs are left out, so it says nothing about them. If compromises are not
  random, the interval is about the games that did not fail, and a reader must look at `pairs`,
  `compromisedGames` and `compromisedBy` beside it. `compromisedBy` matters because a pair with a
  compromised game is left out: an agent that fails in positions it would lose raises its own
  mean, and `compromisedBy.agent` shows that.
- **There is no per-game interval**, here or anywhere (spec 6.10).
- It is not a claim that the two agents differ. It is a description of one match.

## What is enforced by code and what by review

- **By code.** The `TypeError` checks of point 7, the same-id check of point 3, and the label rule
  from decision 0023. `agentSeed` is a pure function with tests of its range and of the four seeds
  of a pair.
- **By review.** That `pairStatistics` is a consumer of results and is never given to an agent.
  It reads records, which hold both teams and every event, so it is ground truth about finished
  games, like `replayGame` (decision 0022). Nothing in the boundary check sees this.
- **By review: no state across `start` calls.** `playMatch` passes the same two agent instances to
  every game of the match. Spec 6.3 says that whatever an agent remembers during a game lives in
  the function `start` returns, so an agent must keep no state across `start` calls. The leak this
  closes: in game 1 of a pair the opponent's team is the agent's own team from game 0, with the
  same battle seed, and later pairs could use what earlier pairs showed. Today's agents keep none.
  Nothing in the code enforces it. The salt of decision 0027 closes seed inversion (an agent
  finding its pair from its own seed); it does not close this route.
- **Not detected.** The unseen mix of two matches in point 8. The uniqueness of agent seeds across
  pairs in point 4. Records pooled from runs at different commits (point 8).

## What was measured

- **Tests.** `packages/arena/test/match.test.ts` has 5 tests: 3 pairs of `movesFirst` against
  `random` in `gen9randombattle`, then determinism, and that every record replays, with
  `tierSize({ smoke: 2, full: 6 })` pairs. `packages/arena/test/statistics.test.ts` tests
  `pairStatistics` on hand-made records, with no simulator.
- **Measured with `npm run repro` on Windows at `804338b`**, the last code commit (the commit that
  added this record changes documents only): `repro: OK, 4 steps passed`, 50 test files and 953
  tests (smoke tier; 48 and 918 at the end of wave 6), 88 preserved files, 105 files in the boundary
  check (101 before).
- **No pinned count of an existing test changed.**

## The Nightly schedule

This closes the item left open in decision 0017 point 4 and restated in 0021, 0022 and 0023.

- The first scheduled Nightly run is run 47284038423, event `schedule`, on `main` at `ed63e17`. Its
  conclusion is success, with both jobs green: the full tier on Node 22 on `ubuntu-latest` and on
  `windows-latest`.
- GitHub reports its creation time as 2026-12-04 06:47:12 UTC, which is 30 minutes before the
  cron slot `17 7 * * *` (07:17 UTC). It is recorded as GitHub reports it. No cause is claimed.
- It tests the code of `main`, not the code of the `stage1/*` branches.
- It was read at 2026-12-04 07:16 UTC with `gh run list --workflow nightly.yml --event schedule
  --limit 3`.
- Decision 0024 supersedes the status in decision 0023 ("as of 2026-12-04 03:29 UTC ... no
  scheduled run at all"). The first scheduled run now exists.

## Points of earlier records that this record adds to or replaces

- Decision 0023, the Nightly schedule paragraph and its last point (the item "stays open"): the item
  is closed. See the section above.
- Decision 0020 point 2 gave the record a `pair` field (`{ index, game }` or `null`). `playMatch`
  now fills it, and `pairStatistics` refuses a record where it is `null`.

## Known gaps

- The agent-seed rule does not promise distinct seeds across pairs (point 4).
- The check for a mixed match cannot see two matches with non-overlapping pair indexes (point 8).
- The seed and teams comparison is by JSON text, so a hand-built record with another key order is
  refused.
- Hashes of decision 0022 are still not confirmed on Linux, and no CI run of this commit exists.
  Later: CI run 47256852892 at commit `b9b068d` (ubuntu) confirmed them.
- No game result of any agent against another is recorded here. `pairStatistics` is tested on
  hand-made records, and `playMatch` on one real pairing, `movesFirst` against `random`.

## Consequences

- `docs/ARCHITECTURE.md`, `docs/INFORMATION_BOUNDARIES.md` and `docs/REPRODUCING.md` are updated in
  the same change.
- Later waves that compare agents give `playMatch` the pairs and read the result with
  `pairStatistics`, and report `pairs`, `compromisedGames` and `compromisedBy` beside the interval.
