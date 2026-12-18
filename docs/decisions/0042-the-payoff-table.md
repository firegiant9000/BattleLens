# 0042. The payoff table

Date: 2026-12-08. Status: accepted.

## Context

`describeView` (`packages/payoff/src/describe.ts`) turns a player's view and a set for each opposing Pokémon into a
description; `rebuild` (decision 0040) turns that into a battle; decision 0041 and the second half of the fidelity test
(S2-33) say how well the two together reproduce the next turn. This record covers the function that uses them,
`payoffTable` (spec 6.8): for every action the looking side may take and every plain action of the opposing side, in
each of several samples of sets, what the position is after the turn. It also records what the description leaves out
(the stand-ins of `describe.ts`) and the numbers of the fidelity test, since the table is only as good as they are.
Wave 8 of the implementation plan for Stage 2 (branch `stage2/payoff`).

## Decision

1. **What the table holds** (`packages/payoff/src/table.ts`, exported from the index with `sampleSeed`; the pinned export
   list is `['payoffTable', 'sampleSeed']`).
   - `payoffTable(view, samples, options, seed)` returns `{ side, rows, samples }`. `rows` are `view.legalActions` in
     order as plain actions (the `possiblyIllegal` key is dropped; Terastallization rows stay). Each sample holds its
     `sets`, its `columns`, and `cells[row][column]`.
   - The columns of a sample are read from one battle rebuilt with that sample's sets: the opposing side's omniscient
     legal actions that are plain moves or switches (no modifier), in order. A switch column therefore never goes to a
     fainted Pokémon, nor to one that has not appeared (the description holds only the ones that have).
   - A cell is `{ refused: true, reason }` or `{ refused: false, ended, winner, looking, opposing }`. `looking` and
     `opposing` list every Pokémon of that side after the turn as `{ name, hp, maxHp, status, fainted, active }` (status
     is the simulator's id, empty for none); `ended` and `winner` come from `statusOf` (`winner` is null until the battle
     has ended). The table is a JSON copy and holds no battle; a test checks it equals its own JSON copy.
   - `reason` of a refused cell is the `reason` field of the `IllegalChoiceError` the simulator's refusal raised: the
     simulator's own text, without the side and the choice that the error's message adds. Only the ROW's refusal
     (trapped, a dropped modifier on a forced move, and so on) makes a refused cell. Every other throw, from
     `describeView`, `rebuild`, reading the columns, the column's choice, the turn, or a forced switch, is thrown on as
     `AdapterError('position-exception', message, { cause })`; no cell is left out, skipped or defaulted. An empty
     `samples` or any key of `options` is a `TypeError`.
   - A dead end is an outcome, not an error. When the last opposing Pokémon that has appeared faints, the rebuilt battle has
     no forced switch and the position is not playable: the opposing side's active has fainted and both sides have a move
     request (decision 0040, point 12; `isDeadEnd` of `sim-adapter`). The cell then holds that position with `ended: false` and the fainted Pokémon,
     and nothing tries to continue it.
   - `looking` and `opposing` are in the simulator's current order of the side's team (the active first after a switch), not the
     order of the view, so a Pokémon is matched by its `name`, never by its index.
2. **Forced switches inside a turn** are answered with the side's first listed legal action. While the battle has not ended and a
   side has a forced-switch request, every side that has one is given its first listed action (both do when both
   fainted in one turn), and that is one step; more than ten steps throw a position exception. The reason is that every
   rung of the ladder answers such a request that way (spec 6.9), so the table values a position as the rungs would play it, and
   no choice of a replacement is made from the real game.
3. **Every cell of a sample shares one seed.** `sampleSeed(seed, sample)` is mulberry32 (from `core`) started from
   `(seed ^ Math.imul(sample + 1, 0x9e3779b1)) >>> 0`, with four draws, each the 32-bit value of the draw shifted right by 16, so each of the four
   numbers is a 16-bit integer, as `Seed` requires. Every cell of a sample rebuilds the position again with that seed, so
   the cells of a sample differ only by the row and the column, not by luck; a different sample has another seed. A test pins
   `sampleSeed(5150, 0)` to the literal `[45634, 1432, 59666, 38023]`. `seed` and `sample` must be integers from 0 to 2^32 - 1
   (a `TypeError` otherwise).
4. **`EFFECT_IDS`** (`describe.ts`) maps each effect id the tracker can show to the simulator's id, by block.
   - Volatiles, side conditions, weather, terrain and field effects `rebuild` sets are mapped to the same id. The client's names for
     a trapping move (Bind, Wrap, Fire Spin and so on) map to `partiallytrapped`, with the move.
   - Real state of the simulator that `rebuild` cannot set (stockpile, bide, uproar, rollout, ice ball, autotomize,
     foresight, miracle eye, mimic, lock-on, rage, echoed voice, power trick, the three primal weathers, the pledge
     combinations) is kept with its own id on purpose: `rebuild` refuses the description, so the position is never
     silently changed. A table for such a position throws a position exception.
   - `typechange` and `typeadd` are null: type state, not a volatile. `types` is left unset and `rebuild` falls back to the species'
     types, a named gap.
   - One-turn states that end before the next request (protect, endure, roost, help hand, follow me, rage powder, focus
     punch, shell trap, beak blast, magic coat, snatch, powder, spotlight, the protecting moves and their bunker forms, quick
     guard, wide guard, crafty shield, mat block) are null: they cannot be in a position a player decides from.
   - An id of the tracker with no row at all makes `describeView` throw.
5. **What a player's view cannot give, and what `describeView` puts there** (the header of `describe.ts`, item by item):
   - `slotConditions` is empty on both sides (the tracker never sees Wish and drops Future Sight and Doom Desire).
   - `shiny` is false (it changes no rule of play).
   - `lastMove` is null.
   - A benched opposing Pokémon that is not fainted, has Regenerator (the tracked ability, else the set's) and is below
     full HP: the numerator is raised by floor(maxHp / 3) of the display, at most the whole, as the silent heal on
     switching out did; the real figure is that or one more, so this is an approximation.
   - Each side's `totalFainted` is the tracker's `TrackedSide.totalFainted`, the count of `|faint|` lines, which both
     players see; unlike `faintedCount` it keeps a Pokémon Revival Blessing brought back (2026-12-17, T01-5).
   - `lastItem`, `ateBerry` and `transformedInto` come from the tracker, and `baseSpecies` (the first species seen) when
     transformed; a transformed Pokémon is described with the species it copied.
   - `statusSource` is the move the `-status` line of a `slp` or `tox` named (`rest` from `[from] move: Rest`), which the
     tracker keeps; it is unset where the line named none. By an owner ruling of 2026-12-17 (T01-4): the log shows it to
     both players, and without it a Rest's sleep counts for Sleep Clause and draws a random length.
   - `statusAttempts`, `types`, `illusion` and `baseAbility` are left unset, and `rebuild` falls back.
   - PP of a Pokémon whose request lists none (own bench, both opposing): the maximum less the uses the tracker counted, so what
     Pressure took beyond one a use, and what Spite or Eerie Spell took, is missing.
   - `exact` and `exactState` are never set.
   - Own Pokémon under an Illusion are taken from the tracker's active entry; the own Pokémon the disguise is named after is
     described as not seen.
   - An own fainted Pokémon with no maximum HP in the request, and none from the tracker or one that does not fit the
     species' HP stat range (Terapagos, whose tracked maximum is that of another forme): the HP stat from the base HP, the
     request's level, IV 31 and EV 84. It matters only for Revival Blessing.
   - An own bench Pokémon the tracker has not seen: `appeared` false, `enteredTurn` null, zero boosts.
   - The own Choice lock is read from the request. Under Struggle only, the locked move is the one with the largest share of its PP used
     (at least half), at 0 PP. **Three false cases are named, not fixed.** (a) A move disabled another way (Taunt, Torment,
     Disable, Imprison, Throat Chop, Heal Block, Gravity, Gigaton Hammer, Blood Moon) can leave the same request as a Choice
     lock, and is then described as one (a move at 0 PP is disabled too, but when every other move is at 0 PP in the request the
   one usable move is not described as a lock). (b) The largest share used can name a move the real lock was not on, because
     Pressure drains two PP a use and the tracker counts one. (c) By an owner ruling of 2026-12-08, a transformed Choice holder
     offered only Struggle is not locked: its uses are counted over the battle against the original move's PP and the request lists no
     copied move, so `rebuild` gives the copied moves 5 PP and offers one the real battle does not. Named, not fixed.
   - Silent volatiles the tracker never sees (lockedmove, the opposing choice lock, twoturnmove, truant, unburden, stall and
     others) are missing from the description.
6. **The HP stand-in.** A shown percent p of D stands for the middle of the integers in the range it covers, which supersedes the
   rounding of decision 0040. The range is ((p-1)M/D, pM/D], where M is the maximum HP, with two edges: a shown 100 is only
   the maximum, and a shown 99 (D - 1) covers everything up to M - 1, because the display caps the percent at 99 while
   HP is below full. This was changed in S2-33 (commit e443137). Its smoke pin moved from 298 to 297 identical positions, which is the
   cap of 99 at M - 1 changing one Dedenne damage roll (game 3, turn 29).
7. **Fields wave 8 added to the Stage 1 tracker, beyond spec 6.3's table.** `TrackedSide.teraUsed` (whether the side has seen
   one of its Pokémon Terastallize: set by a terastallize line, never reset, so a fainted Tera user still counts; commit d245272)
   and, on the tracked Pokémon, `gender`, `lastItem`, `ateBerry` and `transformedInto` (commits ba006c9 and 346cfab).
   `rebuild` needs them to describe a position a player can know: `teraUsed` says whether Terastallization is still available,
   and the other four closed the S2-33 fidelity groups of the same names. `describeView` hands `teraUsed` to `rebuild`. The
   `teraUsed` check in `testkit` is strict in random formats (tracker and truth must agree). Elsewhere it is loosened to one
   direction: it fails only when a Pokémon has Terastallized in truth and the tracker says unused, because the simulator nulls
   `canTerastallize` for Mega and Z-Move holders and outside Generation 9, so the truth's own "used" flag is not reliable there.
   Spec 6.2 and decision 0029 list the only changes to Stage 0 and Stage 1 packages, and 6.3's table lists the tracked
   view's fields; these five go beyond both, so they are named here, in the wave's decision.
8. **Pinned expectations changed in a Stage 1 package.** Each new field has a tracker check against truth in `testkit`, so
   `TRACKER_CHECKS` grew from 22 to 27 (`teraUsed`, `gender`, `lastItem`, `ateBerry`, `transformedInto`); the count is pinned in
   `packages/testkit/test/tracker-check.test.ts`. The empty view pinned in `packages/tracker/test/tracker.test.ts` (lines 46-47)
   gained `teraUsed: false` on each side. The counts in other documents change at the close-out of the stage.
9. **The numbers of S2-33** (full tier, `packages/payoff/test/fidelity.test.ts`): 3336 positions, 3071 compared, 2679
   identical (87.2%; the gate is 85%), 264 left out and one more behind an Illusion, 0 throws. By turn: up to 5, 90.2% of 184;
   up to 15, 92.1% of 480; after that, 86.0% of 2407 (the spike behind the spec had 97.0, 94.0 and 88.4).
   - Named log groups left: the opposing HP percent off by one (the largest group, inherent to a shown percent); shiny (5); a
     Mamoswine with `tera:Normal` and its HP (5); a blank line against `|` (6); Sticky Web against Stealth Rock (4);
     weather, terrain and Reflect durations; sleep turns; the toxic amount; `lockedmove`; Wish (the tracker never sees it).
   - Request differences, 141, grouped by the first differing key: `active[i].moves[i].pp` 55 (PP drained by Pressure or
     Spite), `side.pokemon[i].condition` 46, `side.pokemon[i].baseAbility` 14 (Trace), `wait` 13, `active` 6,
     `active[i].moves[i].move` 2, `forceSwitch` 2, `active[i].moves[i].disabled` 2, and one (a request real null against rebuilt a
     request).
10. **Tests** (`packages/payoff/test/table.test.ts`): each cell equals the steps done by hand with the same seed; rows and
    columns (two samples whose sets differ in a move have different columns, no modifier, no switch to a fainted or unseen
    Pokémon); the table equals its JSON copy and is the same on a second call; a set with Arena Trap makes every switch row refused and
    leaves the move rows with outcomes; a set with a move the format does not have makes a position exception; a dead end is an
    outcome with `ended` false; an option and an empty list of samples are a `TypeError`; and a loop over positions of seeded
    games (60 at the full tier) in which every cell is an outcome or a refusal.

## Consequences

- The cost of a table is one rebuild per cell and one per sample for the columns; the look-ahead decides how many samples and how many
  rows it can afford.
- A position with a state `rebuild` refuses (item 4, second block) makes the table throw. That is the intended failure, counted
  by the failure measurement of decision 0043.
- The stand-ins of item 5 are the known ways a table can disagree with the real game; none is silently fixed.
