# 0038. The same-rule test, and part two of the ladder

Date: 2026-12-07. Status: accepted.

## Context

Wave 6 of the implementation plan for Stage 2 (tasks S2-24 and S2-25, branch `stage2/belief-max-damage`, on top
of wave 5) adds the agent `belief-max-damage`: the damage rule of `max-damage` (decision 0034) with one guess for
each set that the beliefs (decisions 0035 to 0037) still hold for the opposing active Pokémon, instead of one
fixed guess. It adds a test that the rule is the same rule, and three more matches of the ladder. This record
gives how a guess is made, the test and its counts, the three lines, and what they do and do not show.

## Decision

1. **How a guess is made** (`packages/reasoning-agents/src/belief-max-damage.ts`, `defendersOf`). There is one
   guess for each set still possible, and its weight is the set's weight. The nature, EVs and IVs are the set's.
   - *Item.* If the view shows the item gone, the guess has no item. If the view shows an item held, the guess has
     that item, whether or not it is the original one; when it is the original one and the belief fits, that
     equals the set's item. If the
     view has not seen the item, the guess has the set's.
   - *Ability.* If the view shows an ability marked not original, the guess has that one. Otherwise it has the
     set's. An original ability keeps the set's id: As One is shown as `asone` while the set holds
     `asoneglastrier` or `asonespectrier`.
   - The implementation plan named only the overrides for a not-original item and ability. Taking an original held
     item from the view is a choice of the builder: it changes a guess only when the belief does not fit the view
     (the Illusion case of decision 0037).
   - *Which belief.* The belief of the opposing active Pokémon is the one with its name. The tracker's opposing
     team always holds the active Pokémon, so a missing belief cannot come from a real view, and the agent throws
     if it does. With no opposing active Pokémon (a forced switch) no move is scored and no guess is needed.
   - *The table.* It is an argument (`beliefMaxDamage(table)`), and the agent's `info.datasets` names its id.
     `beliefsOf` runs on every request that has an opposing active Pokémon, so a species that is not in the table
     compromises the game at the first such request: `calculator-error` with the detail `unlisted-species`
     (decision 0036; the owner's ruling of wave 5). `packages/reasoning-agents/test/agents.test.ts` tests it.

2. **The same-rule test** (test 13 of the specification, `packages/reasoning-agents/test/same-rule.test.ts`). It
   plays `oracle-max-damage` against `moves-first`, hands every observation of its side to a view of its own, and
   at every ordinary move request with two or more plain moves compares the move `oracle-max-damage` chose with
   the move the rule gives when its only guess is the true set (the belief of the test is made from the set the
   simulator created the opposing active Pokémon with, as its only set). The battle seeds are 100 to 100 plus the number of games minus one.
   - *The counts.* At the full tier (100 games): 1,841 decisions compared, agreement 1.0, 0 differences, no
     compromised game. At the smoke tier (6 games): 94 compared, 0 differences. The test requires an agreement of
     at least 95%; it held.
   - *The causes.* A difference would be put down, in this order, to: the own active Pokémon transformed; the
     opposing active Pokémon transformed; an HP fraction on a move whose damage depends on HP (counted only when
     one of the two chosen moves depends on HP); a volatile that the view does not describe to the calculator (a
     named set: `flashfire`, `slowstart`, `unburden`, `protosynthesis`, `quarkdrive`); a forme; or unexplained,
     which is pinned at 0. Every cause counts 0. With no difference in the sample, the causes are named but none
     was observed. The test also records the oracle's scores and both actives' effects for each difference, and
     checks that the answer with one set left agrees with a belief computed from the table and the view.
   - *The transformed Ditto.* Whether an Imposter Ditto was in those 100 games was not checked. The case of the
     agent's own active Pokémon being transformed (its request shows its own stats, not the copied ones) is
     covered by the test of `max-damage` in wave 4 (S2-16), which uses the same `decideByDamage`.
   - *Why 1.0 is credible.* Only the best move has to match. The attacker's stats are exact, from the request.
     With the true set the guess differs from the truth only by the HP the view rounds from a fraction and by
     volatiles, which rarely change the best move.

3. **The three lines.** Run from a clean tree at `0228de1` (the manifest says `"dirty": false`), on the tuning
   seeds, 1,000 pairs per match, in one process (about six minutes), with the salt
   `43c03b3694983512fe8e5d7bd8f326f1` and the table `sets-gen9randombattle-3e1a4678a1ba8a7d`, and a results folder
   outside the repository. The printed lines:

   ```
   belief-max-damage vs max-damage: mean pair score 0.5285, 95% interval [0.5190, 0.5385], pairs played 1000, complete 1000, incomplete 0, compromised games none
   belief-max-damage vs moves-first: mean pair score 0.8615, 95% interval [0.8465, 0.8760], pairs played 1000, complete 1000, incomplete 0, compromised games none
   belief-max-damage vs oracle-max-damage: mean pair score 0.4980, 95% interval [0.4950, 0.5005], pairs played 1000, complete 1000, incomplete 0, compromised games none
   ```

   All three matches are reportable and none has a compromised game. For comparison, the lines of part one
   (decision 0034, tuning seeds): `max-damage` against `moves-first` 0.8420 and against `oracle-max-damage`
   0.4700.

4. **Tuning-seed status.** These are tuning-seed numbers. They are not a reported result, and no figure of the
   final report may be taken from them. No choice (a rule, a guess, a rounding) was made by looking at them, and
   no result on the reporting seeds has been looked at.

5. **What the lines show** (specification, section 11: rung 2 may not beat rung 1). On these 1,000 pairs and
   this salt, `belief-max-damage` scores 0.5285 against `max-damage`, and its interval, 0.5190 to 0.5385, lies
   wholly above 0.5: on these seeds it did better than the fixed guess. It scores 0.8615 against `moves-first`,
   above the 0.8420 of `max-damage`, and against `oracle-max-damage`, which reads the true set, its mean is
   0.4980 and the interval, 0.4950 to 0.5005, contains 0.5, so on these seeds the line does not tell the two
   apart. That is all the lines say. They say nothing about the reporting seeds, they do not say how much of the
   difference from `max-damage` is the belief and how much is the rule's tie-breaking or anything else, and the
   interval covers the sampling of these pairs only, not a different choice of seeds or salt. The difference
   between 0.8615 and 0.8420 is of two separate matches and is not tested here.

6. **Ladder changes.** `LADDER` in `bench/suites/ladder/suite.ts` has five matches, in the order of the
   specification (6.12). `ladderAgents(table)` takes the set table, and `RunLadderOptions.table` is required. The
   command loads the table file on every run, and the manifest records `table: <id>` beside `salt`, including a
   run with no `belief-max-damage` match. `ResultManifest` in `core` is unchanged. `player-view` re-exports the type
   `TrackedPokemon`, and `reasoning-agents` depends on `beliefs`; the `reasoning-agents` row of the import table
   already listed it.

7. **Pinned hashes.** None changed. The log hash of game 0 (battle seed 300, team seeds 400 and 401) is the same
   for `belief-max-damage` as for `max-damage`, `20f2b368856a35cfb46c44d45740e7baf15fe6023967f575ab8c6a8e1e5d4b17`,
   since the same moves were chosen in that game; `agents.test.ts` now pins it for both. The pin for
   `belief-max-damage` is confirmed on Windows only; the claim for Linux waits for CI.

## Consequences

- The ladder has five matches. The look-ahead matches of the next wave add theirs to `LADDER` and their agent to
  `ladderAgents`.
- Counts. `npm run repro` on the development machine (Windows) at `0228de1`, the last code commit (the working
  tree held only this wave's documents): `repro: OK, 4 steps passed`, 66 test files and 1335 tests (1334 passed,
  1 skipped: the exact rebuild of the set table, which runs in the full tier only) against 65 and 1320 at
  `db42b05`, the end of wave 5 (1 file and 15 tests more), 88 preserved files matching, 143 files passing the
  boundary check (140 before). The new test file is `packages/reasoning-agents/test/same-rule.test.ts`; the
  tests added to existing files are in `packages/reasoning-agents/test/agents.test.ts` and
  `bench/test/ladder.test.ts`.
- The next free decision number is 0039.
