# 0043. K and the failure measurement

Date: 2026-12-09. Status: accepted.

## Context

The look-ahead (spec 6.9) builds a payoff table (decision 0042) of `K` samples of the sets its beliefs allow, at every
decision. Two things have to be fixed before it is written: how often building a table may fail (spec 6.12 and section 7,
test 11), and `K`, which is bounded by the time the six look-ahead matches of the ladder may take (spec 6.12, 12 hours
a night). This record gives the measurement that answers both, the two failures it found and what was done about
them, the numbers, and the value of `K`. Wave 8 of the implementation plan for Stage 2 (branch `stage2/payoff`).

## Decision

1. **The threshold is a rate.** At most 5 failed decisions per 6,000 (about 0.083%), over at least 6,000 decisions from
   at least 200 games. By an owner ruling of 2026-12-07; spec 6.12 and section 7, test 11 said a fixed count of 5, which
   is stricter the larger the sample. `withinThreshold` is `enough && no compromised game && failed * 6000 <= 5 * decisions`
   (a compromised game cuts its decisions short, so a run with one is not a measurement).
2. **What is measured** (`bench/suites/look-ahead-failures/`, `npm run bench:look-ahead-failures`). Game k is game 0 of
   pair k of the `measurement` seed range, `belief-max-damage` against `belief-max-damage`. Player 1 also builds a payoff
   table (`K` samples drawn from its beliefs, `mulberry32` from its game seed) at each ordinary move request with more
   than one legal action, and discards it. The games are therefore `belief-max-damage`'s: a test replays pair 0 and
   compares the events and the log hash, and another shows `games.jsonl` is the same byte for byte for one salt.
   - A new request after an action that was refused as `possiblyIllegal` is not a new decision. This is not tested:
     the agent is private and neither agent ever has an action refused. The action is unchanged; only the draws of
     the private stream differ.
   - Only a throw of `payoffTable` is caught, to be counted (spec 6.12 has the measurement count them; 6.10 forbids an agent to catch one). The summary groups
     the failures by reason, stage (describe, columns, rebuild, turn, submit, other) and the innermost cause's message,
     with the game and turn of the first of each.
3. **The first timing run** (20 games, `K` 4, at `cdd0c1c`): 352 decisions (17.6 a game), mean 1151 ms a decision
   (median 1126, p95 2093), 408 s. Two failed, both `position-exception`, "the columns could not be read from the rebuilt
   position" (game 1).
4. **The spec 6.12 gate failed.** `K` = 4 did not fit: 2,400 games x 17.6 decisions x 1.151 s = 13.5 hours for the six
   look-ahead matches alone. By an owner ruling of 2026-12-08, payoff was made faster before anything else.
5. **What was fixed, in order.**
   - `f0cbae3`, `findSpread` tried an EV of 0 last, so a special attacker's unused Attack (0 EVs, 0 IVs) took about
     8,000 `statModify` calls a rebuild (20,005 calls a rebuild on average). EV 0 is now tried third. A cell went from
     7.41 to 2.04 ms (a rebuild from 6.14 to 0.96 ms). The fidelity counts did not change at the full tier (view 2679
     of 3071; from truth 3405 of 3407; next turn 4055 of 4060).
   - `1239937`, the two failures: an own active Minior in Meteor forme (Shields Down), whose request details keep the core
     forme while its stats are the Meteor's. `describeView` now takes the tracker's forme when it is another forme of the
     same species (the active Pokémon only, not transformed), with the request's as `baseSpecies`.
   - `416b90a`, fixes from a review.
6. **The second timing run** (20 games, `K` 4, at `1239937`): 352 decisions, 0 failed, mean 351.7 ms a decision (median
   353.6, p95 483.9), 127.2 s (6.36 s a game).
7. **The reckoning.** About 88 ms a decision for each sample. The six look-ahead matches are 2,400 games and 42,240
   decisions: about 1.03 hours for each unit of `K`. The rest (the ordinary play of those games, about 7 minutes, and the
   five other matches, minutes by decisions 0037 and 0038) is about 0.5 hours. With a margin of 25%, `K` = 8 gives
   (8.25 + 0.5) x 1.25 = 10.9 hours and `K` = 9 gives 12.2. **`K` = 8.** The look-ahead of wave 9 also scores each cell,
   and `defendersOf` makes duplicate guess queries (the deferred item of decision 0039): that time is not in this
   figure, so wave 9 times a night again before the reporting runs.
8. **The full measurement** (`--games 400 --k 8`; 400 and not the default 300, because 300 games give about 5,280
   decisions, fewer than 6,000). Every run, in order:
   - At `1239937`, clean tree, salt `5bd9b067...`: 400 games, 6,503 decisions (16.26 a game), 25 failed, enough, **not
     within the threshold**, no compromised game; milliseconds a decision mean 700.3, median 721.3, p95 939.1; 4,600.8 s.
     All 25 were `position-exception`, "sample 0 could not be described", caused by the tracker's effects `fallen1` to
     `fallen5` (Supreme Overlord) having no row in `EFFECT_IDS`, in 10 games (89, 119, 150, 162, 184, 254, 261, 334, 341
     and 369), which replaying all 400 games at `K` 1 with the run's salt found.
   - At `416b90a`, a duplicate started by mistake and left running: the same 6,503 decisions and the same 25 failures,
     mean 692.8 ms. An independent repeat.
   - **The fix** (`79913ac`, tests `1fe6b80`). A mapping to null alone would be wrong: the simulator sets
     `abilityState.fallen` once, at switch-in, and `rebuild` resets `abilityState`, so a Kingambit would lose its
     10 to 50% boost. The description gains `fallen` (1 to 5, the active Pokémon only), `describeView` reads it from
     `fallenN`, and `rebuild` validates it (1 to 5, active, Supreme Overlord) and sets `abilityState.fallen`. A test
     shows that leaving it out changes the next turn.
   - **The result**, at `79913ac`, clean tree, salt `4d82dec8298e514889146b99e8fc1a1c`, in a results folder outside the
     repository, stamp `20261209T022637Z`: 400 games, 6,503 decisions (16.26 a game), **0 failed**, no compromised game,
     enough, **within the threshold**; milliseconds a decision mean 723.5, median 735.9, p95 992.7; 4,758.0 s. `K` = 8
     re-reckoned from it: 90 ms a decision for each sample; 42,240 x 0.7235 s = 8.5 hours, plus 0.5, times 1.25 =
     11.2 hours, which fits 12.
   - **The commits after the run**, none of which can add a failure, so the run stands for the branch's head:
     `ae47bd2` and `c18e261`, a failure now names its cause (the message of `payoffTable`'s error ends with the
     innermost cause's, and the suite groups by reason, stage and that message, with the first turn): failure text only;
     `b1e7a12`, a Choice holder whose other moves are disabled only by 0 PP is not described as locked: no new throw;
     `0a8d6cd`, a sleeper's unknown tries are capped, not refused (a recharge turn makes no try; decision 0040 has a dated
     note): this removes a throw; `7637720`, rule `SYMBOL-IMPORT` of `check-boundaries` (payoff's `src/` may take only
     `rebuild`, `choose`, `legalActions`, `statusOf`, `truthOf`, `requestOf`, `moveInfo` and `speciesInfo` as values from
     `sim-adapter`): no change at run time. They came from the wave's review.
9. **A new reason, and what `calculator-error` means now.** `position-exception` joins the arena's `ADAPTER_REASONS`
   (`packages/arena/src/game.ts`), as `unlisted-species` did in decision 0036; without it the arena would record a
   table's throw as `agent-error` with no detail. A game whose agent lets it escape is compromised as `calculator-error`
   with the detail `position-exception`. As spec 6.10 says, `calculator-error` is a wider label than its name: an adapter
   the agent called could not answer, and the detail says which.

## Consequences

- The failure gate of test 11 is met by the measured run: 0 of 6,503 decisions, against a limit of 5 in 6,000.
- Wave 9's look-ahead uses `K` = 8. Its timing is measured again before the reporting runs (item 7).
- Any later change to `describeView`, `rebuild` or `EFFECT_IDS` can add a failure, and the measurement is run again
  from a clean tree. It is a long run (about 80 minutes) and never part of `npm test`.
- The measurement counts a failure by its innermost cause, so a wrapper that differs only by its sample groups with
  the others.
