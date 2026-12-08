# 0034. The ladder suite, and the first two matches of the ladder

Date: 2026-12-06. Status: accepted.

## Context

Wave 4 of the implementation plan for Stage 2 (tasks S2-15 to S2-19, branch `stage2/max-damage`, on top of
wave 3) adds the package `reasoning-agents` with the first agent that decides from a player's view,
`max-damage` (decision 0033 has its fixed guess), and a suite that plays the ladder of matches the
specification lists (6.12). Only the first two matches of the ladder exist so far: `max-damage` against
`moves-first` and `max-damage` against `oracle-max-damage`. This record gives the suite, the two lines
printed by a run of those two matches on the tuning seeds, and what the lines do and do not show.
Decision 0025 is the record of the baseline suite, whose form the ladder follows.

## Decision

1. **The suite** (`bench/suites/ladder/`: `suite.ts` the code, `run.ts` the command line; the script is
   `npm run bench:ladder`). Like the baseline suite it lives in `bench/`, so the package import table does
   not cover it.
   - *The matches.* `LADDER` in `suite.ts` lists them in the order of the specification: two for now, 1,000
     pairs each. The first agent of a match is the one scored. Later waves add theirs. The agents it can play
     are found by `info.id`: `max-damage`, `moves-first` and `oracle-max-damage`. A match that has an oracle
     agent is labelled `oracle` and the others `player`.
   - *The seeds* (`bench/suites/shared/seeds.ts`, the seed ranges of the specification, 6.11). `pairsFor`
     gives the pairs of a range: pair `k` has battle seed `seed4(battle + k)` and two generated teams from
     `seed4(teams + 2k)` and `seed4(teams + 2k + 1)`. The bases are 1,000,000 and 2,000,000 (baseline),
     3,000,000 and 4,000,000 (tuning), 5,000,000 and 6,000,000 (reporting), 7,000,000 and 8,000,000
     (measurement). The ladder takes `--seeds tuning` (the default) or `--seeds reporting`. The reporting
     seeds are for the final report only; no choice is made by looking at them. Pair `k` is the same for
     every count, so a shorter run plays a prefix of a longer one. A pair count under 1 or over 500,000 is
     refused before a folder is created. The baseline suite is unchanged and keeps its own pairs.
   - *The 5% rule.* A match is reportable when its incomplete pairs are at most 5% of the pairs played. A
     match that is not reportable has no statistics: its line gives the pair counts and the compromised
     games, and no figure of strength, and its `summary.json` entry has `statistics: null`.
   - *Compromised games* are counted by reason and by detail, sorted by reason and then by detail, and
     printed on the match's line.
   - *What is written.* Under the results folder, `player/` and/or `oracle/` (a folder only for a label that
     has a match), each holding a new folder `<stamp>-ladder-<seeds>/` with three files: `manifest.json`
     (the result manifest, with the commit, the dirty flag, the seeds and the salt), `games.jsonl` (one
     record a line) and `summary.json` (the seeds and, for each match, the pair counts, `reportable`, the
     pair statistics and the compromised counts). An existing folder is refused before anything is played.
     The bootstrap seed of the intervals is 20261205, with 10,000 resamples.
   - *The command.* Options `--seeds`, `--pairs`, `--matches` (names `agent:opponent`, an unknown one is a
     bad argument), `--results-dir`, `--stamp` and `--salt` (32 lowercase hex characters keying the agents'
     seeds; random when absent, and written to the manifest). Exit 0 means it ran, 1 that it could not
     run, 2 bad arguments.

2. **The two lines.** Run from a clean tree at `7356de7` (the manifest says `"dirty": false`), on the
   tuning seeds, 1,000 pairs per match, with
   `npm run bench:ladder -- --matches max-damage:moves-first,max-damage:oracle-max-damage` and a results
   folder outside the repository. The printed lines:

   ```
   max-damage vs moves-first: mean pair score 0.8420, 95% interval [0.8260, 0.8575], pairs played 1000, complete 1000, incomplete 0, compromised games none
   max-damage vs oracle-max-damage: mean pair score 0.4700, 95% interval [0.4600, 0.4800], pairs played 1000, complete 1000, incomplete 0, compromised games none
   ```

   Both matches are reportable (no incomplete pair) and neither has a compromised game. The pair scores in
   the two `summary.json` files, as counts of pairs at each score:

   | Match | 0 | 0.5 | 1 |
   | --- | --- | --- | --- |
   | `max-damage` vs `moves-first` | 20 | 276 | 704 |
   | `max-damage` vs `oracle-max-damage` | 83 | 894 | 23 |

   (No pair scored 0.25 or 0.75.) The result folders are not committed.

3. **What the lines do not show.** They are on the tuning seeds. They are not a reported result, and no
   figure of the final report may be taken from them. The tuning seeds exist so that a rule can be looked
   at while it is built; no result on the reporting seeds has been looked at and no choice has been made from one. The one use of that range is the test "--seeds selects the range" in `bench/test/ladder.test.ts`, which plays a single pair on it only to check that the manifest carries the range's seeds.

4. **What the lines show.** On these 1,000 pairs of games, with the salt of the run, `max-damage` scores
   well above one half against `moves-first`, and its interval does not reach 0.5. Against
   `oracle-max-damage`, which has the same rule but reads the opposing Pokémon's true set, its mean pair
   score is 0.47 and its interval, 0.46 to 0.48, lies below 0.5, so on these seeds the agent that knows
   the set does better, by a small margin: in 894 of the 1,000 pairs the two agents split the pair. That is
   all the lines say. They say nothing about the reporting seeds, they do not say how much of the gap is the
   fixed guess (decision 0033) and how much is something else, and the interval covers the sampling of
   these pairs only, not a different choice of seeds or salt.

5. **The pinned log hash.** `packages/reasoning-agents/test/agents.test.ts`, "game 0 has the pinned log hash
   on every system", pins the log hash of game 0 (battle seed 300, team seeds 400 and 401, `max-damage` as
   `p1` against `moves-first`): `20f2b368856a35cfb46c44d45740e7baf15fe6023967f575ab8c6a8e1e5d4b17`. It was
   pinned from a run on the development machine (Windows). It is not yet confirmed on Linux: that
   confirmation comes when CI runs this branch, and until then the claim "on every system" is the test's
   name and not a result.

6. **The tests of the wave.** `packages/reasoning-agents/test/agents.test.ts` holds what is true of every
   reasoning agent (it plays seeded games with no compromised game and each record replays, an instance that
   has played one game plays the next as a fresh one does, two plays give equal records, the pinned hash),
   and that a failure compromises the game: a line the tracker cannot read gives `calculator-error` with the
   detail `protocol-exception`, and a query the calculator refuses gives the detail `calculator-exception`;
   in both the game has no winner and its record replays. The forget test shows that what one `start` call
   builds does not carry into the next game: the instance that played game A and a "fresh" one (the same
   module-level agent object, so all per-game state lives inside `start`) produce equal records for game B,
   and game A is checked to have had decisions. It cannot detect state kept at module level, which remains
   held by review. The other new test files are
   `packages/reasoning-agents/test/damage-rule.test.ts`, `packages/reasoning-agents/test/max-damage.test.ts`,
   `bench/test/seeds.test.ts` and `bench/test/ladder.test.ts`.

## Consequences

- The ladder has one command and one place to add a match. A later match needs its agent in `ladderAgents`
  and a row in `LADDER`.
- A match is never reported on a pair count the 5% rule does not allow. A run with more incomplete pairs
  gets a line without a mean.
- `reasoning-agents` may import `core`, `calc-adapter`, `player-view`, `beliefs` and `payoff`
  (`docs/ARCHITECTURE.md`, section 2). `beliefs` and `payoff` do not exist yet; the plan adds them in later
  waves, and the boundary check accepts a row that names a package that is not there.
- Counts. `npm run repro` from a clean tree at `4e5bc2e`, the last code commit of the wave (the commit after
  it changes documents only), on the development machine (Windows): `repro: OK, 4 steps passed`, 60 test
  files and 1225 tests (55 and 1185 at `38ecc47`, the end of wave 3), 88 preserved files matching, 128
  files passing the boundary check (116 before).
- The next free decision number is 0035.
- Corrected by decision 0039: the seed-range test no longer plays a game on the reporting seeds.
