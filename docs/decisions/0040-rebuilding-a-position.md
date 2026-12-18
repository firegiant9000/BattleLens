# 0040. Rebuilding a position

Date: 2026-12-08. Status: accepted.

## Context

Wave 7 of the implementation plan for Stage 2 (branch `stage2/rebuild`, on top of wave 6) adds
`rebuild(description)` to `packages/sim-adapter`: it builds a new simulator battle at a described position, at a
move request for both sides, so that a look-ahead agent can play it forward. The implementation plan numbered this
record 0039; the review of waves 0 to 6 took that number, so this is 0040 and the fidelity of a rebuild measured
against ground truth is decision 0041. This record gives what `rebuild` sets, what it refuses, what a description
holds, how each value a player cannot count is filled in, what was found for each thing an earlier attempt missed,
what is left as a gap, and which tests changed.

## Decision

1. **What `rebuild` does** (`packages/sim-adapter/src/rebuild.ts`). It reads only its argument: it takes no snapshot
   and no other battle. Every failure is a `SimulatorError`: a malformed description, a position that is not an
   ordinary move request, a state it has no rule for. It never returns a battle with part of the description left
   out. Only singles formats are handled. The order is:
   - *Validate*, before anything is built, inside the same guard that wraps the build, so a missing field is a
     `SimulatorError` too.
   - *Pack and create.* Each side's teams are packed in the described order with the active Pokémon first, and the
     battle is created from them (`create`). The new battle switches in the first Pokémon of each side, which is the
     described active one, and nothing is switched in twice. A format with team preview is given default choices so
     that it reaches a move request; the packed first Pokémon are the leads.
   - *Make a generator for the stand-ins* (point 7).
   - *Wipe the start-up.* The leads' switch-in effects are removed from every Pokémon (volatiles, boosts, the ability
     state, the forme), and so are the weather, the terrain, the effects the field holds, the side conditions and
     the slot conditions. The format's rules, which sit among the field's entries but are not conditions (the sleep
     clause), stay. The action queue is emptied.
   - *Each side's counts, then each Pokémon.* Per side, first: `pokemonLeft` and `totalFainted`. Then, per Pokémon:
     forme and details; the looking side's stats and maximum HP; HP; item, last item and ate-berry flag; ability and
     its state; boosts; last move; types and an Illusion; Tera; turns active; move slots and PP; major status and its
     state.
   - *The turn*, then the effects (point 6), then the pass the simulator runs at the end of each turn to set
     disabled moves and trapping from what is in force, then the move request for both sides.
   - *The random numbers last.* The battle is reseeded from the description's seed as the final step, so every draw
     made while building (a gender, a stand-in, a starter's roll) is gone, and the next turn draws from the seed the
     description holds.
   - Stats, HP and PP are assigned, never started through the simulator's own setters, which clamp, recompute or
     print. The simulator's recompute of stats and maximum HP is never called on the looking side after its stats
     are assigned.

2. **What a description holds beyond the interface in the implementation plan** (`packages/sim-adapter/src/position.ts`).
   Each is either required, because a player's view can fill it or because the simulator's state is wrong without
   it, or exact-only, because only ground truth holds it and a description made from a view leaves it out.
   - `format` (required). The rebuild must know which format to create; the truth had no accessor for it.
   - `slotConditions` on each side (required). A player sees a Wish and a Future Sight start, and they decide the
     next turn.
   - `teraUsed` on each side (required). The simulator has no side flag: using Tera sets `canTerastallize` to null on
     every Pokémon of the side, and a Tera user that fainted has lost `terastallized`, so the side's use cannot be
     derived from the Pokémon.
   - `totalFainted` on each side (optional, 2026-12-17, T01-5): how many times one of its Pokémon has fainted, a
     Pokémon Revival Blessing brought back still counted, as the simulator's `totalFainted` (which Supreme Overlord
     reads) is. Where it is not given, it is the side's Pokémon fainted now; fewer than those is refused.
   - `lastItem` and `ateBerry` (required). Recycle, Harvest, Pickup, Bug Bite, Cud Chew and Belch read them.
   - `lastMove` (required). Encore, Disable-type moves that cannot be used twice, and Instruct read it.
   - `transformedInto` (required): the species name the Pokémon copied, or null.
   - `gender` (required on the opposing side; the looking side has it), `shiny` (required). The switch details show
     both, and a wrong gender changes the `|switch|` line and Attract and Rivalry.
   - `appeared` (required): whether the Pokémon has been active at some point of the battle. Every listed opposing
     Pokémon has. The once-per-battle flags are set for it: `previouslySwitchedIn`, `swordBoost`, `shieldBoost`,
     `syrupTriggered` and `heroMessageDisplayed`: the first is at least 1, and each of the others is set only when its
     ability is the Pokémon's base ability (Intrepid Sword, Dauntless Shield, Supersweet Syrup) or, for the Hero
     message, when it is a Palafin-Hero.
   - `baseSpecies`, `baseAbility`, `types` and `illusion` (optional, top-level fields of a described Pokémon, not
     part of `exactState`). A player's view shows each of them, so a description made from a view can fill them, and
     the rebuild is wrong without them. `baseSpecies` is the species before a transformation or an in-battle forme
     change (the switch-in details show it); when it is given the Pokémon is packed as that species, so its base
     stats, its HP and the looking side's spread search use the right one, and it is then made the described species
     as before. `types` are the current types (a type change, Protean, Libero, Soak, Burn Up and Terastallization
     show them). `illusion` is the name of the same-side Pokémon an Illusion shows it as; it is on any described
     Pokémon, because the looking side knows its own disguise and describeTruth keeps the opposing one too.
     `baseAbility` is the ability before any change: it moved out of `exactState` after the first draft because a
     player sees an Imposter's base ability in its own request, and without it the request of a transformed Ditto
     could not be reproduced from a view. Unset, `baseSpecies` is `species`, `types` are the species' own, `illusion`
     is none and `baseAbility` is the set's ability.
   - `statusSource` and `statusAttempts` (optional, on a status). `statusSource` is the id of the move that caused
     the status where the log names it (`rest`, from `[from] move: Rest`). A sleep from `rest` is rebuilt with the
     sleeper as its source, as Rest sets it, so Sleep Clause does not count it (2026-12-17, T01-4); any other status
     has no source, which Sleep Clause counts as the foe's doing. `statusAttempts` is the number of times a
     sleeper has tried to move since it fell asleep (point 7).
   - `exactState` (exact-only): `activeMoveActions`, `itemKnockedOff`, `abilityState`, `timesAttacked` and `stats`.
     The opposing side's own stats are computed from its set; `exactState.stats` is used for a Pokémon that has
     transformed, and for nothing else on that side.
   - On each effect: `began` (the turn it began, or null) is required; `exact` (the numbers ground truth holds) is
     exact-only; `move` and `layers` can come from a view.
   - On a status: `statusBegan` is required, `statusExact` is exact-only.

3. **The fields `truthOf` gained in this wave** (`packages/sim-adapter/src/truth.ts`), all additive.
   - On an effect: `stage`, `time`, `startTime`, `trueDuration`, and `by` (the name of the Pokémon a slot condition
     came from, for slot conditions only).
   - On a Pokémon: `statusState`, `activeTurns`, `activeMoveActions`, `lastItem`, `ateBerry`, `itemKnockedOff`,
     `abilityState`, `canTerastallize`, `baseSpecies`, `types`, `illusion`, `lastMove`, `timesAttacked`, `shiny`,
     `transformedInto`.
   - On a side: `pokemonLeft` and `totalFainted`. On the battle: `format`.
   - Their meanings, as the simulator's code gave them (the first drafts were wrong in places):
     - `canTerastallize` is the simulator's value, `string | false | null`: a type; `false` when the Pokémon
       temporarily cannot (it has transformed into Ogerpon or Terapagos, and switching out restores it); `null` on
       every Pokémon of a side that has used Tera.
     - `lastItem` is the item it last ate or used up. Knock Off, Trick and a theft leave it unchanged. It is `''`
       when the Pokémon has none or Harvest or Recycle gave it back. This holds from generation 5.
     - `itemKnockedOff` is set only by the generation 4 mod, so it is always false in generation 9. A knocked-off
       item shows only as an item that is gone, which the truth cannot tell from one never held.
     - `ateBerry` is true once it has eaten a berry: its own, one taken with Bug Bite or Pluck, or one flung at it;
       Cud Chew sets it too. It is never reset.
     - `transformedInto` is the name of the species the Pokémon is while transformed, which is the copied species.
       The simulator keeps no reference to the Pokémon copied. It equals the target's name only when the target has
       no nickname. It is null when not transformed.
     - `startTime` is for sleep only. Confusion stores only `time`.
     - A bad poison's `stage` is the number of residual damages taken since it began or since the last switch-in; the
       damage of the turn it began already counts.
     - A lead has `activeTurns` of 1 right after team preview, because the count also ticks once before turn 1.

4. **`REBUILD_EFFECTS`** (exported from `rebuild.ts` and the package index) lists every id `rebuild` can set. An id
   not in it, or in the list of another kind, throws in validation before anything is built. The list is written out
   by kind, with no derivation from the dex.
   - *Volatiles:* aquaring, attract, charge, choicelock, commanded, confusion, curse, destinybond, disable,
     dragoncheer, embargo, encore, flashfire, focusenergy, gastroacid, glaiverush, healblock, imprison, ingrain,
     laserfocus, leechseed, lockedmove, magnetrise, minimize, mustrecharge, nightmare, noretreat, octolock,
     partiallytrapped, perishsong, protosynthesis, quarkdrive, saltcure, slowstart, smackdown, stall, substitute,
     syrupbomb, tarshot, taunt, telekinesis, throatchop, torment, truant, twoturnmove, unburden, yawn; and the
     volatile a two-turn move holds for itself while it charges: bounce, dig, dive, electroshot, fly, freezeshock,
     geomancy, iceburn, meteorbeam, phantomforce, razorwind, shadowforce, skullbash, skyattack, solarbeam,
     solarblade.
   - *Side conditions:* auroraveil, lightscreen, luckychant, mist, reflect, safeguard, spikes, stealthrock,
     stickyweb, tailwind, toxicspikes.
   - *Slot conditions:* futuremove, healingwish, lunardance, revivalblessing, wish.
   - *Weather:* hail, raindance, sandstorm, snowscape, sunnyday.
   - *Terrain:* electricterrain, grassyterrain, mistyterrain, psychicterrain.
   - *Field effects:* fairylock, gravity, iondeluge, magicroom, mudsport, trickroom, watersport, wonderroom.

   The rebuild test rebuilds every position of the seeded random-battle games (`tierSize({ smoke: 14, full: 70 })`
   games), so an id seen in any of them that is not in the list would throw there.

5. **What `rebuild` refuses**, each with a `SimulatorError` that names the cause.
   - *Stockpile, Bide, Uproar and Rollout.* Their state (layers and the stat changes they made, damage stored, turns
     of the lock, the count of the chain) is not carried by the description.
   - *The primal weathers.* Setting one needs an ability as its source.
   - *Any id not in the list,* including an effect of another format, and an id of one kind listed as another. One
     unknown id among known ones still throws: nothing is left out.
   - *A turn from the future.* `began` of any effect, `statusBegan` and `enteredTurn` must each be null or a whole
     turn from 0 to the current turn; one after the turn, or negative or fractional, throws. A `statusAttempts`
     that is negative or not whole, and a `types` entry that is not a type, throw too.
   - *A forced switch.* An active Pokémon that has fainted is not a move request. So is a side with no active
     Pokémon or two.
   - *A species, move, item or ability the format lacks,* and a format that is not singles.
   - *The validation checks:* a turn below 1; a status outside the seven; a Terastallized Pokémon whose type is not a
     type, or whose side has not used Tera; a stat stage outside -6 to 6; a last move or last item that does not
     exist; between 1 and 6 Pokémon and between 1 and 4 moves; two Pokémon with one name; HP outside 0 to the
     denominator, and `fainted` not equal to HP 0; an active Pokémon with no entry turn or one after the turn; a
     maximum HP, a stat or a PP the dex does not allow; opposing `left` below the Pokémon listed not fainted, or
     above six less those listed fainted, or other than the unfainted count when six are listed; spike layers
     outside 1 to 3, Toxic Spikes outside 1 to 2, any other layered condition above 1; an effect listed twice; an
     effect on a Pokémon that is not active; a sleeper that would already have woken (point 7); a Transform target that is not on the other side, or a transformed
     Pokémon that is not active or has no `baseSpecies`; a disguise (`illusion`) that names its own Pokémon or one
     not on its side; and a move-tied effect without its move (choice lock, locked move, two-turn move,
     Encore, Disable, a delayed move, partial trapping).
   - *A Pokémon the stat search cannot fit* (point 8).
   - *A fixed-length effect that would already be over* at the described turn (point 10).

6. **How the effects are set** (`applyEffects`). The order is Transform; weather, terrain and the field's effects;
   side conditions then slot conditions for each side; then the volatiles of each active Pokémon in ascending
   `exact.order` (the description's order where it is absent); then the described boosts again, because starting an
   effect, or copying with Transform, can change them. Last, every active Pokémon's species, volatile ids and
   (where the description gives them) types are checked against the description, and any difference throws.
   - *Volatiles* are started with the simulator's own starter, with the opposing active Pokémon as source for a
     foe's effect (Taunt, Encore, Disable, Leech Seed, partial trapping and the like) and the Pokémon itself
     otherwise, and then the described numbers are written over what the starter set. Those whose starter throws
     or refuses on a new battle are assigned instead: attract, charge, choicelock, commanded, nightmare, octolock,
     protosynthesis, quarkdrive, smackdown, twoturnmove and the sixteen volatiles of two-turn moves. A starter that
     throws would leave the battle inside an event, so no starter that throws is run. A starter that returns false
     leaves a state that is assigned too. A two-turn move (`twoturnmove`) of Fly, Dig, Dive, Bounce, Phantom Force or Shadow Force without its own volatile in
     the description is given it; the other listed two-turn volatiles are not added.
   - *Weather, terrain, field effects and side conditions are assigned,* not started, so their change events do not
     fire: starting one lets listeners change state the description has already set (an Eiscue in snow, a Wind Power
     Pokémon under Tailwind). The weather, terrain and field effects take the looking side's active Pokémon as
     source; a hazard takes the opposing active Pokémon and any other side condition takes the side's own.
   - *Slot conditions.* A wish belongs to the side's own Pokémon and heals the active Pokémon in the slot, whether
     the wisher is benched or not. A delayed move was used by the opposing side's Pokémon, and its move data is
     rebuilt from the dex (Future Sight's immunity rule is its own). A wish carries no duration in generation 9: its
     `startingTurn` is moved back by the turns since it began (one, when `began` is null), and its `hp` comes from
     `exact`. A delayed move's `endingTurn` is `exact`, else the turn it began plus 1; it lands at the end of
     `endingTurn + 1`, so a description whose move was due before the turn it is rebuilt at throws, and one with
     neither `exact` nor `began` throws. Healing Wish, Lunar Dance and Revival Blessing are set by id.
   - *Transform* copies from the other side's Pokémon whose current or base species is `transformedInto`, the
     active one first, with the simulator's own copy. The target's ability is assigned before the copy so that its
     start does not run. Then the ability and ability state are written, and the times attacked and, only where
     `exactState` carries them, the stats, and where the description gives them, the types (otherwise the copied ones stay); a Pokémon that is not
     Terastallized takes its types as its apparent type. PP is the maximum less the uses. The Pokémon's own base stats and maximum HP stay its own. Where the simulator
     refuses the copy, what it would have copied is assigned.
   - *Order.* Effects are set in ascending `exact.order`; the simulator numbers them as they start, which keeps the
     relative order the handlers depend on. `battle.effectOrder` itself is not set.

7. **Values a player cannot count, and the stand-in for each.** Each stand-in is drawn from a generator made from the
   description's seed, each of its four words moved by `0x9e37 * (i + 1)` and kept to 16 bits, so it is deterministic,
   separate from the battle's own generator and not the next turn's first rolls. It is one sequential generator, drawn
   in the order of the rebuild (the status of each Pokémon in team order, then the effects in the order they are
   set). It is made before the final reseed, which discards every draw of the battle's own. Each draw is conditional on what the player did count: the turns since the effect began, `k`, taken as
   0 when `began` is null.
   - *Sleep.* The simulator draws a length of 2 to 4 (`random(2, 5)`) for a sleep. Each attempt to move while asleep
     (the `cant|slp` line, a Sleep Talk turn included) takes 1 off `time`, or 2 for a holder of Early Bird, and the
     sleeper wakes when `time` is 0 or less, so a sleeper at a request has `time` of at least 1. Rest sets `time` and
     `startTime` to 3. Let `k` be the tries made: `statusAttempts` where the description has it, otherwise the turns
     since `statusBegan`, at most 3 (2 for Rest), taken as 0 when `statusBegan` is null. A Rest user spent the
     turn it rested on Rest, so it has made no attempt by the next request: for Rest the turns are
     `max(0, turn - statusBegan - 1)`. Whether any other sleeper had already moved that turn is not in a description,
     so it keeps `turn - statusBegan`; a description built from a view should give `statusAttempts`. The drop is
     `step * k`, with step 2 for Early Bird and 1 otherwise; the cap of 3 (2 for Rest) applies to the turns of the
     fallback, so the drop there is `min(cap, step * turns)`, and a given `statusAttempts` is not capped. A sleep whose `statusSource` is `rest` has `startTime` 3. Any other sleep draws
     `startTime = random(max(2, drop + 1), 5)` (4 when the drop is already 4 or more), and `time = startTime - drop`.
     A description whose `time` would be below 1 (for example `statusAttempts` of 3 on a Rest) throws: that sleeper
     would have woken (only for a given `statusAttempts`: 2026-12-08, a count of turns in play alone, with no `statusAttempts`,
     is capped and never refused, since a turn spent recharging makes no try). A length of 1 would wake every sleeper at the next turn. describeTruth cannot fill
     `statusSource`, because ground truth keeps no source effect on a status (only the Pokémon that caused it), so a
     Rest in a description made from ground truth is carried by `statusExact`; it fills `statusAttempts` as
     `startTime - time` (halved for Early Bird, and left unset if that does not divide).
   - *Confusion.* `time = random(max(2, k + 1), 6) - k`, the simulator's 2 to 5.
   - *A rampage* (`lockedmove`). `trueDuration = max(1, random(max(2, k + 1), 4) - k)`, the simulator's 2 or 3.
   - *Partial trapping,* only when `began` is known and `exact.duration` is not: `random(max(5, k + 1), 7) - k`
     (at least 1), the simulator's 5 or 6; 8 turns less `k` when the opposing Pokémon holds Grip Claw. A draw whose
     lower bound has reached its upper one takes the lower bound.
   - *Substitute HP.* A quarter of the user's maximum HP, the value the starter gives. The damage the Substitute has
     taken is not shown.
   - *Durations from `began`* (point 10).
   - *Wish's turn* (point 6).
   - *The bad poison stage and the opposing HP* have their own rules (points 8 and 9).
   - Any `exact` number in the description is used over the stand-in.

8. **The opposing HP and the looking side's spread.**
   - *Opposing HP.* A Pokémon that has fainted has 0. Otherwise, when the denominator of the fraction is the rebuilt
     Pokémon's maximum HP, the numerator is the HP; otherwise it is `max(1, floor(maxHp * numerator / denominator))`,
     never more than the maximum. So a Pokémon that has not fainted never has 0.
   - *The looking side's stats are given, not computed.* They and the maximum HP are assigned to both the stored and
     the base stats (the request reads the base ones). The simulator recomputes stats from a Pokémon's set when it
     switches out or changes forme permanently, so a set that does not give the described stats would drift back.
     The rebuild therefore searches, for each of the six stats, for an EV and an IV that give the described value
     with the simulator's own formula, at the Pokémon's level and a neutral nature (Serious). EVs are tried in the
     order 85, 84, 252 down to 0 and IVs in the order 31, 0, 30 down to 1, so the random-battle spreads (85 with 31,
     and 85 with 0) come first. A Pokémon with a fixed maximum HP (Shedinja) has no HP to search; if the description
     differs from the fixed value, it throws.
   - *Limits.* It throws when no spread fits a stat. A stat that needs a boosting nature has no neutral spread and
     throws, which does not occur in the random formats. At low levels several spreads give one stat; the first in
     the order is taken, which may differ from the real one, and a later recompute of another forme could then
     differ. The search is among the current forme's stats; the description holds no base-forme stat to tell
     spreads apart.

9. **What the research found for each thing an earlier attempt missed.**
   - *Wish and the slot effects.* They can be set (point 6). A Future Sight needs its move data; without it the
     delayed hit printed `[still]` and did not land, which was the one real difference in the first rebuilt-against-real
     runs. A wish's source Pokémon is named in its heal line.
   - *Throat Chop.* A volatile with a duration of 2, started cleanly. Its effect is a disabled-move rule, which the
     end-of-turn pass sets.
   - *Ability state.* Truant is a volatile. Libero and Protean are a flag of the ability state plus the changed
     types. Protosynthesis and Quark Drive hold their best stat (and `fromBooster`, a guess, point 11). Gorilla Tactics
     holds a move, Disguise and Ice Face a `busted` flag, and Gluttony, Unnerve, Anger Shell, Berserk and Ripen their
     own keys. The truth carries the primitive keys, the rebuild writes them back (`abilityState`).
   - *Mimikyu.* A busted Mimikyu is the busted forme as its species, and also as its base species, because a permanent
     forme change sets `baseSpecies` to the new forme; with the ability's `busted` flag, it is set from the
     description's species and ability state.
   - *Terapagos and Ogerpon.* A Terastallized Ogerpon, Terapagos-Stellar or Morpeko-Hangry is packed as the forme it
     had before (`battleOnly`), then given its current forme and base species, details and `formeRegression`, as the
     simulator's own Tera leaves them. The looking side's packed set carries the earlier forme's first ability,
     which the simulator restores on fainting; the current ability is assigned afterwards.
   - *The other formes of the format.* Aegislash is a non-permanent forme (its base species stays). Mega, primal,
     Palafin-Hero, Wishiwashi-School, Minior, Meloetta, Darmanitan, Cramorant, Eiscue, Morpeko, Greninja and the crowned
     Zacian and Zamazenta follow one rule: current species, base species, ability and base ability, types and
     details are plain fields, set from the description. The details string keeps the base species for a forme that
     is not permanent. Only Ogerpon and Aegislash are played by name in a rebuild test. Morpeko is set by the same
     code; no test names it, though the seeded random games can draw it. The rest follow from the simulator's code.
   - *Illusion.* The impersonated Pokémon is a same-side Pokémon named in `illusion`; the rebuild sets it,
     since the new battle's own switch-in would pick another. The Pokémon's own `apparentType` stays its own.
   - *Transform.* Set (point 6). A transformed looking Pokémon's description lists its moves as the request does,
     which are the copied ones, so its own base moves are lost and it would take the target's moves back on
     switching out. A limit of the description.
   - *The turn-active counters.* `activeTurns` is the turn less the turn it entered; `newlySwitched` is true at 0.
     `statsLoweredThisTurn` and `statsRaisedThisTurn` are cleared on every Pokémon past turn 1, because a start-up
     Intimidate or Download sets them. Foes' maybe-trapped marks are run as the simulator's own turn end does, above
     generation 2.

10. **Durations.** An effect with `exact.duration` has it. A rampage and Protect's counter hold 1 at a request when no
    exact value is given: the simulator sets 2 at each use and a turn's end takes one off. A charging move's
    `twoturnmove` and the own volatile of Fly, Dig, Dive, Bounce, Phantom Force and Shadow Force hold 1, for the same
    reason; the other listed two-turn volatiles keep the duration their condition gives. Without `exact`, and with `began` known, the turns left
    are `full - (turn - began)`, with these full lengths, taken from the simulator's data:
    - hail, rain, sandstorm, snow, sun: 5 (8 with the extending item); the four terrains: 5 (8); reflect, light
      screen, aurora veil: 5 (8).
    - tailwind 4; luckychant, mist, safeguard 5; fairylock 2; ion deluge 1; gravity, magic room, mud sport, trick
      room, water sport, wonder room 5.
    - taunt 3, encore 3, disable 5 (each one turn longer when the target has not yet moved, which a description
      cannot show; see below).
    - embargo 5; heal block 2 (gen 9 gives it through Psychic Noise; the move itself lasts 5); laser focus 2;
      magnet rise 5; must recharge 2; partial trapping 5 (the stand-in of point 7 replaces it when `began` is known);
      perish song 4; syrup bomb 4; telekinesis 3; throat chop 2; yawn 2.
    - With `began` null the full length is used.
    - Where the result is below 1 and the length depends on something the description cannot show: an extending item
      (Light Clay, a weather rock, Terrain Extender) gives the longer length less `k`; Taunt, Encore and Disable (move
      order) leave 1. Any other effect that would be over throws. Persistent's extra turn is not modelled. An effect
      not in the table keeps the starter's own duration.
    - A Taunt, Encore or Disable that was applied after the target had moved lasts one turn longer than the table.
      A description without `exact` cannot know, so its turns left can be one short.

11. **The named gaps.** Each is something the description cannot carry or a guess the code makes. None is silently
    hidden. The next-turn test sets aside only two of them, the `battle.hints` (Illusion) hint and the benched
    Palafin-Hero message; the others are named here only.
    - *`battle.hints`.* The simulator prints a hint once per battle (the Illusion level hint is the one seen). A
      rebuilt battle may print it where the real one already had, or the reverse.
    - *A benched Palafin-Hero that has not yet come back.* The simulator clears its Zero to Hero message flag when
      Palafin switches out as Zero and sets it at the next entry. `appeared` cannot tell this one apart, so an
      appeared Hero is given the flag set; the real battle prints the message again at the next entry, the
      rebuilt one does not.
    - *Battle Bond's `bondTriggered`,* set by a first knock-out, which the description does not say. It is not set.
    - *The bad poison stage* is over-counted by one on a re-entry when only the turn the status began is known: a
      replacement for a fainted Pokémon enters after the turn's poison damage and a voluntary switch before it, and a
      description cannot tell them apart, so the longer count is used. A Toxic Orb holder poisoned while out is
      counted one lower.
    - *`fromBooster`* of Protosynthesis and Quark Drive is read from `lastItem` being Booster Energy: a guess.
    - *Flags left unset,* as the new battle makes them: `lastMoveUsed`, `lastMoveEncore`, `attackedBy`,
      `moveThisTurn`, `moveLastTurnResult`, `hurtThisTurn`, `faintedThisTurn`, `faintedLastTurn`, the side's last
      move, the battle's last move, `stellarBoostedTypes`. The opposing side's own PP under Pressure (a use costs 2)
      is not a field and is not counted.
    - *Taunt, Encore and Disable* (point 10) can be one turn short without `exact`.
    - *A transformed Pokémon* is given its target's ability before the copy. In the rare case that the ability has an end
      effect (Air Lock, Cloud Nine), that effect runs while rebuilding.
    - *A charging move's* `targetLoc` is not carried; a wish's `startingTurn` is derived, not carried; a delayed
      move's `endingTurn` is derived from `began` where `exact` is absent.
    - *Weather and terrain* are assigned with the looking side's active Pokémon as source; the extended length of an
      item is used only where the plain length would be over.

12. **Team preview and the end of the listed Pokémon.** A format with team preview is run with default choices on
    the new battle, so it reaches a move request. When the last listed opposing Pokémon faints while the side has
    more left, the battle does not end and nothing asks for a switch: the battle goes on with a fainted active
    Pokémon and a move request for both sides, the fainted one's side included. That position is not playable, and
    a look-ahead must treat it as a leaf. `isDeadEnd(battle)` (exported from the package index) names it: it is
    true when the battle has not ended and some side's active Pokémon has fainted while that side's request is not a
    forced switch. An ordinary forced switch (a fainted active with a bench, which the simulator asks to replace) is
    not a dead end: a look-ahead plays it. The simulator ends a battle on `pokemonLeft`, and offers a switch only to
    Pokémon in `side.pokemon`, which holds only those listed.

13. **Tests that changed, and why.**
    - `packages/sim-adapter/test/adapter.test.ts`: the team-preview whole-truth expectation gained `format`,
      `pokemonLeft` (2 and 3) and `totalFainted` 0; the delayed-move expectation gained `by: 'Slowking'`; a
      hand-built Pokémon truth gained `transformedInto: null`.
    - `packages/testkit/test/tracker-check.test.ts`: its hand-built `BattleTruth`, `SideTruth` and `PokemonTruth`
      fixtures gained the new required fields. No behaviour changed.
    - `fixtures/golden/clone-fidelity.json` gained `by: "Slowking"` on the Future Sight slot condition (one line),
      because the slot condition now reports its source.
    - No pinned hash changed. The diff since the end of wave 6 touches one file under `fixtures/`, the golden
      file above, whose line is an expected value and not a hash.
    - New: `packages/sim-adapter/test/rebuild.test.ts`, new cases in `truth.test.ts`, and the description builder
      `describeTruth` in `packages/testkit/src/describe-truth.ts` with its test.

14. **The next-turn comparison inside the rebuild tests** (`packages/sim-adapter/test/rebuild.test.ts`, run at the
    full tier as well as the smoke tier). At each decision point of seeded random-battle games the test makes a
    description from ground truth, rebuilds it, plays the same random choices on a copy of the real battle and on
    the rebuilt one, and compares what each logged (clock lines left out) and then both sides' requests (the request
    counter is left out, and no other field is set aside). A
    difference is named only if it is a line of a known kind present in one log more often than in the other: the
    Illusion hint (in either log) and the Palafin Hero message (only when the real log holds more of them than the
    rebuilt one). That one line is set aside and the comparison resumes. The test asserts that every group named is
    one of the two and that no difference is unexplained. A second pass builds descriptions shaped like a player's
    view (the turn each effect was first seen, no exact numbers) and checks that they rebuild at every position and
    that the fixed-length effects have the turns left the real battle shows; an effect a replacement's switch-in
    starts after the turn's residual shows one more turn than `began` and the table give, and is counted and set
    aside rather than asserted, as are effects with an extending item or Persistent. The rate of identical next
    turns is decision 0041's. That pass checks the rebuild of a view-shaped description, not its next turn: how a
    description made from a player's view plays the next turn at scale is measured by the second half of spec test 7
    in the next wave.

15. **The arena.** `rebuild` throws `SimulatorError`, which carries no adapter reason, so the arena's
    `ADAPTER_REASONS` list (`packages/arena/src/game.ts`) is unchanged. An agent that lets one escape from its choose
    function is recorded as `agent-error`.

## Consequences

- Wave 8 builds its descriptions with `describeTruth` for ground-truth tests and from a player's view for play; the
  view's description has no `exact` numbers, so it depends on the durations of point 10 and the stand-ins of
  point 7.
- A look-ahead that rebuilds must treat the fainted-active position of point 12 as a leaf, and must catch or avoid
  the refusals of point 5 rather than let them reach the arena.
- Point 11 is the list of what a rebuilt position can differ in; decision 0041 gives how often it does.
- The next free decision number is 0041.
