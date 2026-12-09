# 0031. The tracked view gains the turns things began and the effects in play, and seven checks hold them against truth

Date: 2026-12-06. Status: accepted.

## Context

Wave 2 of the implementation plan for Stage 2 (spec 6.3, tasks S2-07 to S2-10, branch
`stage2/tracked-effects`, on top of wave 1) makes the tracker show when things began and what is in play:
the turn each Pokémon came in, the turn a sleep or bad poison began, the effects on the active Pokémon,
the side conditions with their layers, the terrain, the field effects and the turn the weather began.
This record gives how each turn is dated, the fields `truthOf` gained, the seven new checks and the
history they are held against, the table of effect ids, every named exception and latent case with its
cause, the defects found and fixed, the quirks of the client that were mirrored, the sample sizes and
what each check exercised, the pinned tests that changed and the counts. Decision 0029, point 5, says
each field `truthOf` gains is listed in the decision of the wave that adds it. Point 2 is that list.
Decision 0030 is the record of wave 1; this one follows its form.

## Decision

1. **What the tracker now holds.** All of it is read from the protocol lines, after the client has taken
   each line (`packages/tracker/src/tracker.ts`, types in `packages/tracker/src/types.ts`).

   | Field | Holds |
   | --- | --- |
   | `TrackedPokemon.enteredTurn` | The turn at the switch or drag line that last brought the Pokémon in; `null` for one shown without a switch. A lead has 0. An Illusion reveal is not a new arrival; a Baton Pass or Shed Tail switch is, and `enteredTurn` is that turn (the effects passed keep their own `began`) |
   | `TrackedPokemon.statusBegan` | For `slp` and `tox` only, the turn of the line that gave the status; `null` otherwise. Another status, a cure and a faint remove it |
   | `TrackedPokemon.effects` | `TrackedEffect` entries (`id`, `began`, `move`) for the active Pokémon only, sorted by id; empty for a bench entry. `move` is named for Disable (the line names it) and Encore (the encored Pokémon's last move before the line) and is `null` for the rest |
   | `TrackedSide.conditionStates` | `TrackedCondition` entries (`id`, `layers`, `began`), sorted; its ids are exactly `conditions`. Layers are the client's level (Spikes and Toxic Spikes count up, every other condition has 1). `began` is the turn the first layer was set |
   | `TrackedBattle.weatherBegan` | The turn of the `\|-weather\|` line that set the weather (an `[upkeep]` line does not change it); `null` exactly when there is no weather |
   | `TrackedBattle.terrain` | `TrackedFieldEffect` (`id`, `began`) or `null` |
   | `TrackedBattle.fieldEffects` | `TrackedFieldEffect` entries for Trick Room, Gravity and the like, sorted by id |

   The types `TrackedEffect`, `TrackedCondition` and `TrackedFieldEffect` are exported. Whether something is
   present always comes from the client (`pokemon.volatiles`, `side.sideConditions`, `field.weather`,
   terrain, `field.pseudoWeather`); the tracker adds only the date. After each line the tracker drops any
   date the client no longer has an entry for, so every removal path of the client (Yawn ending, a forme
   change, Gravity ending Magnet Rise, a faint, a switch) is mirrored without a hand list. A condition the
   lines never dated gets the current turn.

   **How a turn is dated.** A turn is the client's `battle.turn` at the moment the line that began the
   thing is fed; a lead, shown before the first `|turn|` line, has 0. This equals what the history of
   point 4 calls the turn of the previous decision point, with no arithmetic. Every line fed between
   decision point k-1 and decision point k is fed while the battle's turn is the turn truth had at point
   k-1: the end-of-turn effects and the replacements for fainted Pokémon, which are decision points of
   their own, come after the residual and before the `|turn|` line that advances the turn. An earlier
   rule that counted a line after `|upkeep|` as the next turn came from an earlier find-out (task S2-02)
   and existed only to predict the simulator's duration counters (the discrepancy is in decision 0030,
   point 10); it is not used.

2. **The fields `truthOf` gained** (all in `packages/sim-adapter/src/truth.ts`; nothing was removed or
   renamed). Each is additive, as decision 0029, point 5, allows.
   - `EffectTruth.order`: the simulator's `effectOrder`, a number it gives each effect it starts on a side
     or on an active Pokémon, so a restart gives a larger number. It is present only when the number is
     above 0. Weather, terrain and field effects have no target when they start, so the simulator does not
     number them and they carry no `order`.
   - `PokemonTruth.statusOrder`: the same number for the major status (`statusState`); absent without a
     status or without a number.
   - `PokemonTruth.switchIns`: the simulator's `previouslySwitchedIn`, the number of times the Pokémon has
     been switched in, drags included, never reset.
   - `EffectTruth.source`: for the `partiallytrapped` volatile only, the id of the move that set it, read from
     the effect's `sourceEffect`. The simulator keeps the same property for other volatiles; `truthOf` does
     not pass it on for them, and a test fixes that (a Taunt has none).

3. **The effect id table.** `EFFECT_IDS` in `packages/testkit/src/tracker-check.ts` maps the protocol's
   effect id to the simulator's volatile id.
   - Forty-four rows map to a volatile of the same id: the seventeen of the earlier survey of the client
     against the simulator (taunt, substitute, leechseed, encore, disable, confusion, healblock, yawn,
     magnetrise, charge, throatchop, flashfire, protosynthesis, quarkdrive, noretreat, glaiverush,
     mustrecharge), the gen 9 volatiles confirmed in the simulator's move and condition data (perishsong,
     stockpile, aquaring, ingrain, focusenergy, curse, nightmare, torment, attract, saltcure, smackdown,
     embargo, minimize, tarshot, syrupbomb, laserfocus, imprison, foresight, miracleeye, octolock, powder,
     telekinesis, gastroacid, electrify, destinybond), `partiallytrapped`, and `trapped`. The tracker
     already folds the Stockpile counts, the Perish counts and the two paradox abilities to one id each.
   - Ten partial-trap moves map to `partiallytrapped` (bind, wrap, firespin, whirlpool, sandtomb, clamp,
     infestation, magmastorm, snaptrap, thundercage): the client names a partial trap by its move, and the
     simulator keeps one volatile for all ten. The check compares the tracked move's id with `source` and
     fails with the two ids in its detail when they differ. A tracked id of `partiallytrapped` itself is
     not compared with the source.
   - Eleven rows are `null`, each with its cause on the row: `typechange`, `typeadd` and `formechange`
     (the simulator holds them in the Pokémon's types and species, not as a volatile), `itemremoved` and
     `airballoon` (the client's markers for an item), `slowstart` (the simulator keeps it in the ability's
     state), and `fallen1` to `fallen5` (the same, for Supreme Overlord). A `null` row is not compared.
   - A tracked effect with no row fails the check. The rows were added from games, not guessed: the
     partial-trap rows after national dex games showed Magma Storm, and `trapped` after a random-battle game
     with a Shadow Tag.

4. **The seven checks and the history.** `TRACKER_CHECKS` lists `entered`, `statusBegan`, `effects`,
   `conditionStates`, `terrain`, `fieldEffects` and `weatherBegan` after the fifteen of decisions 0009 and
   0030: 22 in all. The history is a `TurnHistory` (exported from `testkit`; `TruthHistory` extends it
   with `firstSpecies`), which the driver extends at every decision point with `extendTurnHistory`, a pure
   function of the history so far, the previous point and this one. A point is the truth read there and the
   battle's turn; truth carries no turn number of its own, so the driver passes the turn it already
   tracks. All five maps are required, so a history cannot silently skip a check; hand-built histories
   spread `EMPTY_TURN_HISTORY`.

   | Check | Rule | Exercised when |
   | --- | --- | --- |
   | `entered` | Each active Pokémon's `enteredTurn` equals the history's date for the truth's active, by name | An active Pokémon has `enteredTurn` of 1 or more (an arrival after the leads) |
   | `statusBegan` | The tracked date equals the history's for a Pokémon with `slp` or `tox`, and is `null` otherwise | An active Pokémon is asleep or badly poisoned |
   | `effects` | Each tracked effect has a row; a `null` row is skipped; otherwise the volatile is in truth, its `move` equals the tracked move where truth has one, a partial trap's `source` equals the tracked move, and `began` equals the history's date | An active Pokémon has a tracked effect |
   | `conditionStates` | Same ids as truth's side conditions, same layers (1 where truth has none), and `began` equals the history's | Either side has a condition |
   | `terrain` | Same id as truth (or none), and `began` equals the history's | Truth has a terrain |
   | `fieldEffects` | Same ids as truth's field effects, and each `began` equals the history's | Truth has a field effect |
   | `weatherBegan` | Equals the history's date for truth's weather, `null` when truth has none | Truth has a weather |

   The history is derived from truth alone, so the tracker cannot learn from it. A thing present now and
   absent at the previous point began at the turn of the previous point (0 at the first point); a thing
   still present keeps its date; a thing gone is dropped. The cases beyond that:
   - *A restart is a change of `order`.* An effect, a side condition or a major status whose `order` (or
     `statusOrder`) differs from the previous point started again between the two points and is dated
     anew; a Spikes layer added does not change it. Where either point has no `order` (weather, terrain,
     field effects) a `duration` that grew is the fallback, which cannot see a restart that does not
     lengthen the duration.
   - *Court Change.* The simulator moves the states between sides with their numbers. A condition new on a
     side whose number the other side held at the previous point keeps that side's date; where both sides
     held the same id, they swap.
   - *Re-entry.* A Pokémon that left and came in again between two points, so it is the same active at
     both (a switch and then a drag, or a lead dragged back in during turn 1), is seen by `switchIns`
     growing, and is dated to the previous point.
   - *Illusion.* `entered` and `effects` are held to the truth's real active, keyed by its name; `statusBegan`
     is held like the other state of decision 0030, against the entry's own Pokémon and the side's Illusion
     users, and passes when any holder's expected date equals the tracked one.

   `conditionStates` fails wherever `hazards` fails by id, since it holds the same ids; the two report
   together, and a reading of the results counts them as one finding.

5. **Exceptions and latent cases.** Two named exceptions, each in `packages/testkit/src/tracker-check.ts`:
   - *The eleven `null` rows of `EFFECT_IDS`* are not compared (`typechange`, `typeadd`, `formechange`,
     `itemremoved`, `airballoon`, `slowstart`, `fallen1` to `fallen5`), for the causes given in point 3: the
     simulator holds none of them as a volatile.
   - *`statusBegan` on an Illusion side* passes when any holder's expected date (the entry's own Pokémon or
     one of the side's Illusion users) equals the tracked one (point 4).

   These are the cases the checks cannot see or the tracker does not follow, each true of the code today.
   - *Baton Pass.* The simulator numbers the states it passes again and leaves no marker that a pass
     happened, so the history dates a passed effect to the switch turn while the tracker (like the client)
     keeps the original turn. A test pins this limitation. Baton Pass is not in the random battle sets, and
     no sample reached it. The tracker copies the effects the client copies, and its list of the ones not
     passed (stockpile counts, G-Max Chi Strike and the like) mirrors the client's; the client's list lets
     `stockpile` itself through, and the tracker follows it.
   - *Restarts of weather, terrain and field effects* within one gap that do not grow the duration are
     not seen, since the simulator does not number them. No sample showed one.
   - *Illusion reveal.* At a `|replace|` the real Pokémon's `statusBegan` is overwritten by the disguise
     name's, when the disguise has one. A disguise name's sleep that began before the disguise, with the
     real same-name Pokémon asleep earlier, overwrites the real Pokémon's turn. Parked: no check has met
     it, and the fix (copy only when the disguise's date differs from the one it held before the disguise)
     waits for a check that does. `priorEntered` and `priorStatusBegan` are recorded only at a switch or
     drag, so a second reveal after an earlier one uses stale values.
   - *The tracker's fallbacks.* Where no start was recorded, a side condition (`conditionStates`), the
     weather (`weatherBegan`), the terrain and a field effect take the current turn (only legitimate for the
     Quick Guard family of `-block` lines, which have no start line). Whether any point of any sample used a
     fallback was not measured; no mismatch of any scan was traced to one.
   - *`entered` is counted as exercised from `enteredTurn` of 1,* which is every arrival after the leads,
     including one in turn 1 itself.
   - *Duration of weather and terrain.* In decision 0030, point 10, the duration truth shows was one lower
     than the start turn gives at about 14% of weather and terrain points (118 of 851 and 57 of 427). It
     was checked whether the cause is that truth is read after the end-of-turn effects at the decision
     points for replacements: the simulator counts a duration down in the residual and issues that
     request after it, which would explain such points. The recorded example is an ordinary start-of-turn
     point with one residual, which that does not explain, so the cause is still unknown. No check here
     uses a duration except to find a restart (point 4), so none is affected. The rebuild work later in the
     stage must not derive a duration from a start turn without resolving it.
   - *Unknown terrain or field effect.* `feed` refuses a `-fieldstart` or `-fieldend` of a terrain or field
     effect the data has no name for, with the same `AdapterError('protocol-exception')`, as for a weather
     it has no name for. A name passes if the dex knows it, except that a name ending in "terrain" must be
     one of the four terrains.
   - *Not covered by a test:* a Z-Baton Pass or G-Max Chi Strike not passed. The tracker's check for removed
     effects reads the one active Pokémon of a side, which is right for singles, the only battles in scope.

6. **Defects found and fixed.** In the tracker (`packages/tracker/src/tracker.ts`), each with a unit test:
   - The client removes effects on paths the tracker did not follow (Yawn ending as a status, a forme
     change taking away a type change, Gravity grounding a Pokémon with Magnet Rise). The tracker now
     compares its dates with the client's volatiles after each line instead of listing the paths.
   - On `|replace|` the real Pokémon's date and its effects stayed on the disguise name; they move to the
     real name, and the disguise name's `enteredTurn` is restored to its value before the disguise, since
     the disguise never came in. The real Pokémon's own `statusBegan` is replaced only when the disguise
     name has one.
   - G-Max Chi Strike and Z-Baton Pass were missing from what Baton Pass passes and what it accepts.
   - Court Change swaps the dates of the conditions it swaps, as the client swaps the conditions.

   In what the checks hold it to (`packages/testkit/src/tracker-check.ts`, `packages/sim-adapter`):
   - The id table had no row for the ten partial-trap moves or for `trapped`.
   - The history did not see a restart where no duration grew (a substitute that ended and was set again
     between two points, a status that ended and began again), so `order` and `statusOrder` were added to
     `truthOf` (point 2). That removed the substitute and toxic spikes mismatches of the first run.
   - The history read the Court Change of the first run as a new stealth rock dated to the later turn.
   - The history did not see a Pokémon that left and came back in one turn as a new arrival. This first
     used a count of the turns since the switch and then, because that missed a re-entry from the turn of a
     replacement, `switchIns`.
   - A wrong partial-trap move passed. `source` was added so that it fails.

   The wide scans of point 8 found no mismatch caused by `tracker.ts` in task S2-10; each defect above was
   in the history or in the table.

7. **Quirks of the client that were mirrored.** The client removes some effects on a switch, on a faint,
   when a status ends (confusion goes with a cured non-major status) and on a forme change, and it does not
   pass some on a Baton Pass; the tracker follows the client's presence and drops its own dates to match
   (point 1) and copies the client's Baton Pass list (point 5). The client swaps the same list of side
   conditions on Court Change, and the tracker keeps a copy of that list (`SWAPPED_CONDITIONS`), pruned
   afterwards to the client's own presence. The client holds a `-formechange` as no volatile, so none is
   tracked. The client does not record a second start of an effect already present, so the tracker keeps the
   first turn. A weather set again while it is already up is refused by the simulator before any line is
   printed, so it cannot occur in gen 9.

8. **Sample sizes and results.**
   - *The acceptance test* (`packages/testkit/test/tracker.test.ts`) plays four samples, each against truth at
     every decision point, with the tracker fed p1's stream in even games and p2's in odd games. At smoke
     size: 15 random-battle games, 5 seeded random-battle games, 10 `gen9ou` games and 10 `gen9nationaldexag`
     games. At full size (`tierSize`): 60, 5, 20 and 20. All pass at both sizes: every check passes at every
     compared position, and each of the 22 is exercised in the random-battle samples.
   - *The seeded games* are random-battle games 108, 327, 553 and 594, which set Trick Room (the field
     effects check is not exercised in the smoke or the full random sample), and 485, which holds a
     trapped Pokémon (Shadow Tag). A test asserts that the seeded games exercise `fieldEffects` and
     `effects`, so a reseed cannot drop them. They were found by the scan below.
   - *The wide scans* (outside the tests, with the same driver): random-battle games 0 to 649 (seeds
     61000 + g), `gen9ou` games 0 to 19 and `gen9nationaldexag` games 0 to 19, after the last code
     change of the checks: all with `mismatches=0 errors=0`. The first scan of 650 found 3 mismatches, all the
     `trapped` row; it was fixed and rescanned.
   - *Exercised counts,* the number of compared decision points at which each check had something to get
     wrong, from the same scans (the `gen9ou` and `gen9nationaldexag` games use the fixed teams of the
     fixtures):

     | Check | Random battle (650 games) | `gen9ou` (20) | `gen9nationaldexag` (20) |
     | --- | --- | --- | --- |
     | `ownHp` | 26275 | 953 | 1104 |
     | `oppHp` | 26107 | 929 | 1132 |
     | `status` | 9947 | 99 | 717 |
     | `boosts` | 13466 | 617 | 426 |
     | `weather` | 3010 | 84 | 351 |
     | `hazards` | 12166 | 617 | 1142 |
     | `movesSubset` | 30619 | 1131 | 1539 |
     | `team` | 36854 | 1334 | 1764 |
     | `counts` | 30359 | 1054 | 1492 |
     | `level` | 37783 | 1334 | 1764 |
     | `fainted` | 30359 | 1054 | 1492 |
     | `item` | 35454 | 1334 | 1731 |
     | `ability` | 33948 | 1334 | 1764 |
     | `teraType` | 29920 | 982 | 1176 |
     | `moveUses` | 37010 | 1312 | 1742 |
     | `entered` | 36853 | 1304 | 1733 |
     | `statusBegan` | 3050 | 0 | 544 |
     | `effects` | 2780 | 346 | 123 |
     | `conditionStates` | 12303 | 617 | 1142 |
     | `terrain` | 1222 | 0 | 259 |
     | `fieldEffects` | 22 | 0 | 0 |
     | `weatherBegan` | 3010 | 84 | 351 |

     In `gen9ou`, `statusBegan`, `terrain` and `fieldEffects` were not exercised, and in
     `gen9nationaldexag` `fieldEffects` was not: the fixed teams never put a Pokémon to sleep or badly
     poison one (`gen9ou`), set a terrain (`gen9ou`) or set Trick Room or Gravity. A check that passes
     there says nothing about those three.

9. **Step 3 (spec 6.3), the new checks in the other formats.** The seven new checks hold in `gen9ou` and
   `gen9nationaldexag` (point 8: no mismatch, no error, 20 games each, with the three unexercised cases
   named). No format's `tracker` criterion changed, so there is no change to
   `packages/formats/src/registry.ts` or to `docs/FORMAT_SUPPORT.md`. Stage 2 needs the checks in
   `gen9randombattle` only.

10. **Pinned tests that changed.** `packages/sim-adapter/test/adapter.test.ts`: the cases that pin the shape
    of `truthOf` gained `order: expect.any(Number)` where the simulator numbers the effect: the weather
    and Aurora Veil case (the screen), the Tera type, Substitute and Protect case (the substitute and the
    stall entry), the delayed-move case (the future move on the slot) and the Spikes layer case (two expectations in one test). The
    weather itself carries no `order`. Four cases were added: a side condition is renumbered after Defog and
    not by a new layer, and a major status and a volatile are numbered while an unstatused Pokémon has no
    `statusOrder`; and the partial-trap source cases (a real Fire Spin has `source: 'firespin'`, and a
    Taunt has none). `fixtures/golden/clone-fidelity.json` (read by `packages/testkit/test/experiment-b.test.ts`):
    each expectation of an effect or a side condition gained the `order` number the simulator gives it
    (choice lock 4, Stealth Rock 5, Disable 5, Taunt 4, Substitute 10, Protect's stall 9 and, set again,
    13, Aurora Veil 10, Encore 11, Future Sight 16), since those expectations compare the whole value. The
    numbers are fixed by the script and the seed. Four cases of that test failed on these until the file
    was changed, which a run of the tests of the packages concerned had not shown, and `npm run repro`
    did. `packages/testkit/test/tracker-check.test.ts` and
    `packages/tracker/test/tracker.test.ts` gained the new fields in their hand-built values and the
    tests of this wave. The pinned numbers of game 0 in `packages/testkit/test/tracker.test.ts` did not
    change: ended, 45 turns, 52 decisions, 479 lines, 46 compared positions.

## Consequences

- The tracker's view now says when a Pokémon came in, when a sleep or bad poison began and what has been
  set on the field and on each side, with the turn. `TrackedSide.active` is still `team[activeIndex]`, so
  earlier readers are unaffected.
- The 22 checks (27 since wave 8, decision 0042) are the gate for the tracker. A later task that changes the view must keep them clean over a
  sample like that of point 8, not only at smoke size. The three cases of point 8 that no fixed-team sample
  exercises are covered only in random battle.
- A change that makes the simulator number weather, terrain or field effects, or that shows a Baton Pass,
  would let the history see the cases of point 5; until then they are latent.
- The unknown terrain or field effect refusal (point 5) is a further input `feed` refuses with
  `AdapterError('protocol-exception')`; no reason was added.
- Counts. `npm run repro` at `dc30304`, the last code commit of the wave (the commits after it change
  documents only), on the development machine (Windows): `repro: OK, 4 steps passed`, 52 test files and
  1147 tests (52 and 1091 at `26762ba`, the start of the wave), 88 preserved files matching, 109 files
  passing the boundary check (109 before). The wave adds no test file. The pull request names the CI and
  Nightly runs, since a document cannot name a run of its own commit.
- The next free decision number is 0032.
- Corrected and extended by decision 0039.
