# 0044. The score and the rule

Date: 2026-12-10. Status: accepted.

## Context

The look-ahead (spec 6.9) builds a payoff table of `K` = 8 samples (decision 0043) at every decision, scores each cell
and picks a row by a rule. Wave 9 of the implementation plan for Stage 2 (branch `stage2/look-ahead`) wrote two scores
and three rules (`packages/payoff/src/choose.ts`), the agents `look-ahead` and `oracle-look-ahead`, and the ladder's
`--k`, `--score` and `--rule`. This record gives how the score and the rule were chosen, on the tuning seeds only, every
candidate's numbers, a defect one candidate's run found and its fix, the times, and what is left open.

## Decision

1. **The candidates.** Every pair of a score and a rule:
   - scores (`CellScore(outcome, side)`): `hp-difference`, the own team's HP fractions summed minus the foe's, over 6;
     and `hp-and-fainted`, that plus half the difference of fainted Pokémon (the foe's minus the own, over 6), divided
     by 1.5 so that it stays within [-1, 1]. Either way a win scores 1, a loss or a refused cell -1, a tie 0;
   - rules (`(table, scores, seed)`): `mean`, `worst-case` and `half-and-half` (the mean of the two). Strictly dominated
     rows are left out before the maximum; ties need exactly equal values and are broken by one `mulberry32(seed)` draw.
   No candidate was added. A rule is given only the table, its scores and a seed, so it cannot know its opponent
   (spec 6.8).
2. **`n`, the salt and the criterion, written before any run.** `n` = 100 pairs a match, from decision 0043's time (0.72 s a
   decision, about 16 decisions a game: about 80 minutes a candidate). The six candidates shared one salt,
   `3b4599b6b097d7ec952762804d7c69d2`, so their agent seeds are the same and the comparison is paired. The criterion:
   among candidates whose two matches are both reportable, the highest mean pair score against `belief-max-damage`; a tie
   at the printed precision is broken by the mean against `moves-first`, then by the order hp-difference/mean,
   hp-difference/worst-case, hp-difference/half-and-half, hp-and-fainted/mean, hp-and-fainted/worst-case,
   hp-and-fainted/half-and-half.
3. **The runs.** `npm run bench:ladder -- --seeds tuning --pairs 100 --score <s> --rule <r> --salt 3b4599b6... --matches
   look-ahead:belief-max-damage,look-ahead:moves-first`, at `d88d7c8`, clean tree, six at once, each in its own results
   folder outside the repository. The printed lines, pairs played 100 in every match:

   | Candidate | vs `belief-max-damage` | vs `moves-first` | Compromised games |
   | --- | --- | --- | --- |
   | hp-difference/mean | 0.6650 [0.6050, 0.7250] | 0.9150 [0.8750, 0.9500] | none |
   | hp-difference/worst-case | 0.7475 [0.6919, 0.8030], complete 99, incomplete 1 | 0.8485 [0.7929, 0.9040], complete 99, incomplete 1 | calculator-error (position-exception) 1 in each |
   | hp-difference/half-and-half | 0.7150 [0.6550, 0.7750] | 0.9000 [0.8550, 0.9400] | none |
   | hp-and-fainted/mean | 0.7550 [0.7000, 0.8050] | 0.9100 [0.8700, 0.9450] | none |
   | hp-and-fainted/worst-case | 0.7300 [0.6650, 0.7900] | 0.8300 [0.7800, 0.8750] | none |
   | **hp-and-fainted/half-and-half** | **0.8050 [0.7500, 0.8550]** | **0.9050 [0.8600, 0.9450]** | none |

4. **The choice: `hp-and-fainted` and `half-and-half`.** `LOOK_AHEAD_DEFAULTS` is `{ k: 8, score: 'hp-and-fainted', rule:
   'half-and-half' }`. hp-difference/worst-case is not reportable (a compromised game in each match), and with its missing
   pair a win it would reach at most 0.75 against `belief-max-damage`, below 0.805, so the choice does not wait on a
   rerun. The pinned game-0 log hashes are re-pinned: `look-ahead` `9fbf1e8c1471f4962a66d6d4cf433c3fb3e21a222084f0eabdf00658c3de5867`,
   `oracle-look-ahead` `84e0511947e25125fd5d2aaea93718240742288c7a88f5c6b77dcab50fc0f7c5`.
5. **The defect the runs found.** Both compromised games are one game seed, and the message was "sample 0 could not be
   described: the tracker shows the effect "trapped", which has no row in EFFECT_IDS". Mean Look, Block, Spider Web,
   Anchor Shot, Jaw Lock and the like give the simulator's `trapped` volatile, linked to a `trapper` volatile on the
   trapping Pokémon, and the tracker shows it; neither payoff's `EFFECT_IDS` nor `rebuild` had a rule for it. As spec
   6.10 says, the fix is in the code that failed, not a skip:
   - `rebuild` sets `trapped` with the foe as its source and links the foe's `trapper`, as the simulator's
     `addVolatile` does, and checks the foe holds `trapper`. A trapped Pokémon that is Ghost-type at the rebuild (a
     Terastallization to Ghost after the trap) is immune to `addVolatile`'s call, yet the simulator keeps the volatile it
     already had, so the two are linked by hand for that case only;
   - payoff's `EFFECT_IDS` gains `trapped`, and a row for every id of the testkit's table it lacked (`electrify`,
     `maxguard` and `instruct` end within the turn; `grudge` is refused by `rebuild`; `gmaxcentiferno` and
     `gmaxsandblast` are partial traps; `formechange`, `itemremoved` and `airballoon` are the client's markers). A test
     keeps the two tables' ids in step;
   - `describeTruth` leaves out `trapper`, which the foe's `trapped` implies, so a trapped position rebuilds from its
     own description.
   The fix changes only games that threw, so the other five candidates' numbers stand. Whether the last candidate to
   finish (hp-and-fainted/worst-case) loaded the fix part-way is not known; it had no compromised game, and the failing
   seed's four games completed in it.
6. **The times.** S2-39's game tests (`look-ahead` and `oracle-look-ahead` at `K` 1): 15.1 and 18.1 s at the smoke tier,
   39.1 and 44.0 s at the full tier. The six candidate runs took about 23 hours each, run together: the six processes
   slowed one another. Two runs alone, at the chosen defaults, `K` 8:
   - 4 games against `belief-max-damage`: 117 look-ahead decisions, 65 s, 0.56 s a decision;
   - 40 games, 10 pairs of each match, at `2a111c1`, clean tree: 1,159 decisions (29.0 a game, against 0043's 16, which
     counted only move requests with more than one legal action), 605 s, **15.1 s a game, 0.522 s a decision**, none
     compromised.
   A night's six look-ahead matches are 2,400 games: 2,400 x 15.1 s = 10.1 hours, plus about 0.5 for the rest, is
   **10.6 hours, within 12**. With decision 0043's margin of 25% it is 13.2 hours, which is not. Whether to keep `K` = 8
   without that margin, lower `K`, or make the look-ahead faster first is the owner's, before the reporting runs.
7. **The failure measurement again.** Decision 0043 has it run again after any change to `describeView`, `rebuild` or
   `EFFECT_IDS`, and the fix of item 5 is one. At `2a111c1`, clean tree, salt `beed54032b51576d3c96c6b25641bd8d`, in
   a results folder outside the repository, stamp `20261210T041956Z` (`--games 400 --k 8`): 400 games, 6,503 decisions
   (16.26 a game), **0 failed**, no compromised game, enough, **within the threshold**; milliseconds a decision mean
   712.3, median 717.2, p95 1007.4; 4,681.6 s. The commit after it changes only tests that pinned the old defaults, and
   documents.

## What the numbers do not show

- They are from the tuning seeds, and 100 pairs a match: the intervals are about ±0.05 wide, and the chosen pair is
  ahead of the next (hp-and-fainted/mean) by 0.05 against `belief-max-damage`, within both intervals. The paired seeds
  make the comparison fairer than independent runs would, but the order of close candidates could change on other seeds.
- Against `moves-first` the five reportable candidates are within 0.085 of one another, and the chosen one is not the
  highest there (hp-difference/mean, 0.9150).
- The reporting seeds were not run or read. Their numbers come from the reporting runs, decision 0046 onward.

## Left open

- `oracle-look-ahead` looks up a created set by the tracked name, so an Illusion user shown as its namesake gets the
  namesake's set.
- The `worst-case` test's game may not separate it from `mean` (no check that their best rows differ there).
- The failure measurement does not build the table the agent builds again after a refused action (decision 0043 names
  this).
- `CellScore` takes the side as a second argument, and dominated rows are left out before the maximum: both are beyond
  the plan's text, accepted in review.
- Some test files import workspace packages their package does not declare (an earlier pattern).
- Two `trapped` volatiles linked to one `trapper` (the push branch, as in the simulator) has no test: in singles each
  side has one active Pokémon, so it is not reached.
- Which move trapped the Pokémon of the testkit's game 485 is not confirmed; its comments now say only that it is
  trapped.

## Consequences

- The look-ahead's defaults are `hp-and-fainted`, `half-and-half` and `K` 8, and the ladder refuses other settings on
  the reporting seeds.
- The owner decides how a night fits (item 6) before the reporting runs.
- Any later change to `describeView`, `rebuild` or `EFFECT_IDS` runs the failure measurement again (decision 0043).
