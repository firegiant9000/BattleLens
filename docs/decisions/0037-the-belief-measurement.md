# 0037. The belief measurement

Date: 2026-12-07. Status: accepted.

## Context

Wave 5 of the implementation plan for Stage 2 (tasks S2-20 to S2-23, branch `stage2/beliefs`, on top of wave 4)
adds the package `beliefs`: the set table (decision 0035) and `beliefsOf`, which gives each opposing Pokémon the
sets it may have with their weights (decision 0036). The specification (7) asks how good those beliefs are before
an agent uses them. This record gives the measurement that answers it, its numbers, and what they do and do not
show. Decision 0034 is the record of the previous measurement, whose form this follows.

## Decision

1. **The suite** (`bench/suites/beliefs/`: `suite.ts` the code, `run.ts` the command line; the script is
   `npm run bench:beliefs`). It lives in `bench/`, so the package import table does not cover it, and it reads
   ground truth (the sets the Pokémon were created with), so its games are labelled `oracle` and written to
   `<results folder>/oracle/<stamp>-beliefs/` with `manifest.json`, `games.jsonl` and `summary.json`. An existing
   folder is refused before anything is played. Options: `--games`, `--results-dir`, `--stamp`, `--salt`.
   - *The games.* Game `k` is game 0 of pair `k` of the `measurement` range of the seed ranges (battle seeds from
     7,000,000, teams from 8,000,000; decision 0034), played between two `max-damage` agents. The default is
     1,000 games. The measured side is an oracle side that hands `max-damage` the observation it would
     have as a player, and at every decision of its own builds a view and compares `beliefsOf(view, table)` with
     the set the truth created each opposing Pokémon with, matching Pokémon by name. A Pokémon is a case at a
     decision when it has appeared.
   - *What is measured for a case.* `inTable`: the true set is one of the sets of the belief's start, which are
     the sets of every table key the first-shown forme stands for (decision 0035, point 4; decision 0036,
     point 2); `startBelief` was added to `beliefs` for this, and gives the belief with no evidence.
     `startWeight` is the start's weight on the true set. `trueWeight` is the belief's weight on it after the
     evidence. `sets` is how many sets are still possible. `fits` is false when the evidence removed every set.
   - *The cause of a miss* (the true set has weight 0, or the belief does not fit): `illusion` when the opposing
     team has a Pokémon whose base ability is Illusion; otherwise `unsampled-set` when the true set is not in
     the start; otherwise `other`. A case with the cause `other` is a defect of the tracker or the beliefs, or a
     cause not yet named.
   - *Errors.* An error from `beliefsOf` is not caught: the game is compromised and counted. Cases of a
     compromised game stay in the summary (none was compromised in this run).
   - *The table.* The committed table, `sets-gen9randombattle-3e1a4678a1ba8a7d`.

2. **The run.** From a clean tree at `4c09515` (the manifest says `"dirty": false`), 1,000 games, with
   `npm run bench:beliefs -- --results-dir <a folder outside the repository>`; it took 65.9 seconds on the
   development machine (Windows). The result folder is not committed. No game was compromised.

   | | cases | in the table | true weight above 0 | mean true weight | mean start weight | mean sets | not fitting: unsampled-set | illusion | other |
   | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
   | all turns | 69,966 | 0.9999285 | 0.9999285 | 0.3374912 | 0.2390923 | 7.509462 | 5 | 124 | 0 |
   | turns 1 to 5 | 10,147 | 1 | 1 | 0.3186499 | 0.2416622 | 8.109786 | 0 | 21 | 0 |
   | turns 6 to 15 | 45,507 | 1 | 1 | 0.3378461 | 0.2384907 | 7.458215 | 0 | 80 | 0 |
   | turns 16 and later | 14,312 | 0.9996506 | 0.9996506 | 0.3497211 | 0.2391829 | 7.246786 | 5 | 23 | 0 |

   (The two rates are fractions of the cases. "Not fitting" counts the misses by cause: a case where the true set
   has weight 0 or the belief does not fit.) The cases by turn add up to the total.

3. **The causes.**
   - `unsampled-set`: 5 cases, all of one species, Thundurus, all at turn 16 or later: a true set that the
     200,000 teams of the table never produced. It is the whole of the 0.0071% of cases outside the table. This
     record does not say whether the five cases come from one game or several; the measurement does not
     count games per species.
   - `illusion`: 124 cases. The species with the most such cases are Tinkaton, Kricketune, Klefki,
     Ogerpon-Hearthflame, Swalot, Glimmora, Pachirisu, Flapple and Snorlax: the Pokémon an Illusion user
     imitates, whose belief takes in what the disguise showed and then does not fit (decision 0036, point 5).
     Nothing throws. The case of a Zoroark under an Illusion that was not exposed is therefore seen, and handled
     as decision 0036 designed it.
   - `other`: 0. No case was left without a cause, so there was no defect to fix.

4. **Rulings.**
   1. `inTable` and `startWeight` are measured against the start of the belief: the sets of every table key the
      first-shown forme stands for (decision 0036, point 2), not the sets of one key.
   2. Under an Illusion that is not exposed, the tracker keeps one entry for each name and merges what the
      disguise showed into the entry of the imitated Pokémon. That entry is scored against the imitated
      Pokémon's true set, as the player believes it is that Pokémon. The Illusion user's own set is measured
      once it is revealed under its own name.
   3. The cause `illusion` is decided for the whole game (the opposing team has an Illusion user), as the
      implementation plan defines it, and before `unsampled-set`. A miss of another kind in a game with an
      Illusion user would therefore be counted as `illusion`; in a game without one there was no `other` case.
   4. `trueWeightAboveZero` is not one minus the not-fitting rate: a belief that does not fit falls back to the
      start, where the true set can still have weight. In this run the two rates are equal in every row because
      the only cases with weight 0 are the five sets outside the table; the 124 illusion misses are cases
      that do not fit and keep their weight from the start.
   5. The summary has a field the plan's interface does not name, `topMisses`: the species ranked by the cases
      that are not in the table plus the cases that do not fit (a case that is both counts twice). It is a
      ranking to find where to look, not a statistic.

5. **What the numbers show.** In 69,966 cases of 1,000 games the true set was among the sets the belief started
   from in all but five, a rate of 0.99993, above the floor of 0.99 the specification sets (7). The evidence
   raises the mean weight on the true set from 0.2391 (the start) to 0.3375, and the mean number of sets
   still possible is 7.51. The weight is higher in later turns (0.3186 in turns 1 to 5, 0.3378 in 6 to 15,
   0.3497 from 16), as more is known. That the weight on the true set is only about a third says that the
   evidence a game gives (moves, an item, an ability, a Tera type) narrows the sets only a little, and the
   agents that use the beliefs will mostly decide among several sets.

6. **What they do not show.** The measurement says nothing about how the beliefs help an agent play: that is
   the next waves'. It is on the measurement seeds (`7,000,000` and `8,000,000`), with `max-damage` on both
   sides, so it sees the Pokémon and moves that `max-damage` plays and brings out, not those of another
   agent. The teams come from the same generator as the table, so a true set outside the table says only that
   the sample of the table lacked it, and the table's own seeds are not the measurement's. The reporting
   seeds were not used.

## Consequences

- A species that is missing from the table makes `beliefsOf` throw `unlisted-species` and the game is
  compromised and counted (decision 0036). None occurred in 1,000 games.
- Pinned counts. No expectation of an existing test about a count changed in the wave. The arena has one test
  row more (`packages/arena/test/compromised.test.ts`), `packages/core/test/errors.test.ts` one test more, and
  the boundary check's own test file two tests more and a name added to a list; the one arena change, in
  decision 0036, is the reason `unlisted-species` is recorded as the detail.
- Counts. `npm run repro` on the development machine (Windows) at `4c09515`, the last code commit of the wave
  (the commit after it changes documents only): `repro: OK, 4 steps passed`, 65 test files and 1320 tests (1319
  passed and 1 skipped, the exact rebuild of the set table, which runs in the full tier only), against 60 and
  1225 at the end of wave 4, so 5 files and 95 tests more; 88 preserved files matching; 140 files passing the
  boundary check (128 before).
- The next free decision number is 0038.
