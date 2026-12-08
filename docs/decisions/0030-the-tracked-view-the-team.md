# 0030. The tracked view grows to the whole team, and eight checks hold it against truth

Date: 2026-12-06. Status: accepted.

## Context

Wave 1 of the implementation plan for Stage 2 (spec 6.3, tasks S2-02 to S2-06, branch
`stage2/tracked-team`) makes the tracker show more than the two active Pokémon: the whole team of each
side, and what each Pokémon carries and has used. This record gives what the protocol client holds for
each field of spec 6.3 and what a comparison with truth showed, the fields `truthOf` gained, the eight
new checks and their rules, every exception the checks name and its cause, every tracker fix and its
cause, the quirks of the client that were found, the pinned tests that changed, the counts, and the
cases known to be latent. Decision 0029, point 5, says each field `truthOf` gains is listed in the
decision of the wave that adds it. This is that list.

## Decision

1. **What `@pkmn/client` 0.7.4 holds for each field.** The client was fed `playerLogOf` lines only, so it
   learns its own side as it learns the opposing one: its own items and abilities are unknown until
   shown. It was compared with `truthOf` at every decision point of 200 seeded random-battle games (26,221
   side positions). Every field is had from the client, from the lines, or both; no field is unobtainable.

   | Field | Source | What the comparison with truth showed |
   | --- | --- | --- |
   | The Pokémon of a side | `side.team`, one entry per Pokémon in the order first shown | It can hold more entries than the real team: a Terastallized Morpeko is held twice (point 8) and an Illusion user's disguise is an entry of its own. The tracker keeps one entry per name |
   | Which is active | `side.active[0]`, null after a faint | Agrees, except that truth keeps a fainted Pokémon as the active until it is replaced |
   | How many it has | `side.totalPokemon`, from the `\|teamsize\|` line (6 until it comes) | 26,221 of 26,221 |
   | How many fainted | The count of entries whose `fainted` is set. `side.faints` is not used | `faints` never goes down, so it was too high after Revival Blessing (point 8) |
   | Level | `pokemon.level`, from the details of the switch line | Agrees |
   | Fainted | `pokemon.fainted`, set by the faint line and cleared by Revival Blessing | Agrees, apart from the Morpeko duplicate |
   | Item | `pokemon.item` and `pokemon.lastItem`: shown, held, or gone with the id the stream named | 43,309 held and 15,458 gone, none differing outside Illusion. The client cannot tell "never shown" from "shown none", and keeps no record of an item that came from elsewhere |
   | Ability | `pokemon.ability` and `baseAbility`, empty until shown | Differs only for As One, where the stream names the abilities it is made of, and after Transform. A forme change makes the client guess the new forme's first listed ability (point 8) |
   | Tera type | `pokemon.terastallized`, set by `-terastallize` or by the switch details, cleared by the faint | Agrees, apart from the Morpeko duplicate |
   | Uses of each move | Not held. `moveSlots[].ppUsed` is PP, which Pressure, Sleep Talk, Leppa Berry and Transform change. Counted from the lines: each `\|move\|` with no `[from]`, Struggle left out | The count never exceeded the PP truth shows as spent, apart from Transform and Leppa Berry |
   | The forme it was first shown as | Not held: a `\|detailschange\|` overwrites it. Taken from the details of the first switch, drag or replace line that names the Pokémon | Compared with truth's species at the first decision point |
   | Effects on the active Pokémon | `pokemon.volatiles`, with no move and no start turn on any entry | The same ids as truth for the effects the spec names, so a check is a list of ids and not set equality. The client also keeps ids truth does not, and truth keeps ids the stream does not show |
   | The move an effect is tied to | Not held. A Disable line names the move; an Encore line does not, so it is the encored Pokémon's last move before the line | 55 of 55 Encore, 11 of 11 Disable |
   | Side conditions | `side.sideConditions`, with a layer count for Spikes and Toxic Spikes only | Spikes 1,224 of 1,224, Toxic Spikes 618 of 618 |
   | Terrain, field effects, weather | `field.terrain`, `field.pseudoWeather`, `field.weather` | Presence and id agree, once truth's format rules are left out of the field effects |
   | Turn a state began | Not held. Read from the lines, with the rule that lines after `\|upkeep\|` or before the first `\|turn\|` belong to the next turn | See the open question in point 10 |

   The last five rows are not part of this wave's view (side conditions and weather are the earlier
   checks of decision 0009); the rest come in the tasks that follow it. The first eleven are what the
   tracker now shows.

2. **The fields `truthOf` gained** (all in `packages/sim-adapter/src/truth.ts`; nothing was removed or
   renamed). `PokemonTruth.name` is the name the protocol lines use, a nickname or the species name,
   with no side or slot prefix. `PokemonTruth.fainted` is the simulator's own flag. `PokemonTruth.created`
   is a `CreatedSet` (exported from the `sim-adapter` index), read from the set the simulator stored: its
   moves, item and ability as ids, its Tera type (null when it has none), its level, its EVs and IVs and
   its nature. A knocked-off item, a replaced ability or a Terastallization does not change it.
   `BattleTruth.field` lists the effects of the whole field (Trick Room, Gravity) as `EffectTruth`. It
   leaves out the effects of the format's rules, such as the Sleep Clause entry of random battle, by the
   effect's type (`Condition` is kept, `Rule` is not), with no list of ids. A Trick Room used this turn
   shows a duration of 4, not 5: the simulator sets 5 and counts it down at the end of that turn.

3. **The tracked view.** A `TrackedSide` gained `team` (every Pokémon the stream has shown, one entry per
   name, in the order first shown), `activeIndex`, `size` and `faintedCount`. A `TrackedPokemon` gained
   `name`, `firstSpecies`, `level`, `fainted`, `item` (`unseen`, `held` or `gone`, each with whether it
   is the original), `ability` (null until shown, with whether it is the original), `teraType` and
   `moveUses`. `original` is false once the stream shows the item or ability came from elsewhere: Trick,
   Switcheroo, Thief, Covet, Pickpocket, Magician and Bestow for items; Skill Swap, Mummy, Lingering
   Aroma, Wandering Spirit, Role Play, Entrainment, Doodle, Worry Seed, Simple Beam, Trace, Receiver and
   Power of Alchemy for abilities. A move another move called, a move continued by a lock and Struggle
   are not counted as uses. The types `TrackedItem` and `TrackedAbility` are exported.

4. **Eight checks follow the seven.** `TRACKER_CHECKS` lists `team`, `counts`, `level`, `fainted`,
   `item`, `ability`, `teraType` and `moveUses` after the seven of decision 0009. A tracked Pokémon is
   matched to the truth's Pokémon of its side by `name`. Every check runs over the whole tracked team of
   both sides, not only the active Pokémon. `trackerMismatches` takes an optional fourth parameter, a
   `TruthHistory` (exported from `testkit`): by side and name, the species truth gave each Pokémon at the
   first decision point. A check that needs it is skipped without it. `runTrackerGame` takes it at the
   first decision point where both sides have an active Pokémon. Each check has a rule and a condition
   under which the driver counts it as exercised:

   | Check | Rule | Exercised when |
   | --- | --- | --- |
   | `team` | Every tracked Pokémon has a truth Pokémon; the active index names truth's active; with the history, `firstSpecies` is the species truth gave | A side has two or more tracked Pokémon |
   | `counts` | `size` equals truth's team size; `faintedCount` equals the number truth has fainted, or is below it by at most one for each fainted Illusion user of that side (point 5c) | A truth Pokémon has fainted |
   | `level` | Equal to truth's level | Always |
   | `fainted` | Equal to truth's flag | A truth Pokémon has fainted |
   | `item` | Held: truth holds that id. Gone with an id: it fails only when every holder still holds it (more than one holder only with an Illusion user). Original with an id: it is the id the set was created with | A tracked item is not `unseen` |
   | `ability` | Truth's ability is the id; when original, it is the created ability or the forme's own | A tracked ability is not null |
   | `teraType` | Equal to truth's Tera type, null equal to null | A truth Pokémon has Terastallized |
   | `moveUses` | No count is above the PP truth shows as spent for that move; a move absent from truth counts as 0 spent | A tracked count is above 0 |

   At smoke size every check is exercised in all three formats (random battle, `gen9ou`, ND AG).

5. **The exceptions the checks name**, each with its cause in a comment in
   `packages/testkit/src/tracker-check.ts`. Two are tolerances on a value: the fainted-count slack of
   (c) and the Leppa Berry allowance of (g). Each is a case where the stream and truth differ by
   construction, and each is as wide as its cause and no wider.
   - (a) *Team-preview entry.* A Pokémon only a `|poke|` line has shown has no protocol name, so the
     client names it by its species (a forme chosen on arrival shows as `Species-*`). Only an entry whose
     name is its `firstSpecies` is matched by species, to a truth Pokémon no name matched; any other
     entry with no name match fails `team`. Seen in every `gen9ou` game, until the Pokémon switches in.
   - (b) *Original ability that is the forme's own.* After a forme change (Mega Charizard Y, Ogerpon,
     Terapagos) the ability is not replaced, but it is not the created one. An original ability is held
     against the created ability or truth's `baseAbility`, which Mummy and Skill Swap leave alone.
   - (c) *Illusion.* The stream puts an Illusion user's moves, item, ability, Tera type and faint under
     the name of the Pokémon it imitates, on the own side's stream as well as the opposing one. An entry
     is held against its own Pokémon and the side's Illusion users, and no other. The `team` active
     index accepts any Pokémon of the team only while truth's active is an Illusion user; the fainted
     count may be one below truth for each fainted Illusion user and never above; an entry shown
     fainted while its Pokémon is alive passes only if an Illusion user has fainted; a Tera type passes
     when an Illusion user has Terastallized to it, or a fainted one was created with it, and a Tera that
     was missed never passes. `movesSubset` keeps its rule of decision 0009: the whole opposing team.
   - (d) *Transform and Mimic.* Mimic adds no volatile; it overwrites the move slot, and the simulator
     restores the slot on switch-out. `movesSubset` is skipped when any holder is transformed or has a set
     that lists Mimic, whatever its slots are now. `moveUses` skips a holder that is transformed or whose
     set lists Mimic and whose slots now differ from its set's; and, for a holder whose set lists Mimic,
     it skips a move in neither its slots nor its set. A Pokémon whose set lists no Mimic is held to every
     move in `moveUses`.
   - (e) *As One.* The stream shows `asone`, `unnerve` and `chillingneigh` or `grimneigh` where truth has
     `asoneglastrier` or `asonespectrier`.
   - (f) *The forme of the first line.* The simulator's details hide Greninja-Bond and Rockruff-Dusk
     behind their base species, Terapagos-Terastal is shown as Terapagos and changes on arrival, and
     Minior-Meteor is shown by the colour of its core. A Pokémon already transformed at the first
     decision point (an Imposter lead) has no history entry and is not compared.
   - (g) *Leppa Berry.* When truth shows a Leppa Berry created and no longer held, the counts of
     `moveUses` may exceed the PP spent by 10 in all, since the berry restored 10 PP. This replaces an
     earlier rule that left every move use of such a Pokémon unchecked.

6. **Tracker fixes, with their causes.** All are in `packages/tracker/src/tracker.ts`, each with a unit
   test.
   - (a) *A guessed ability is not reported.* On a `|detailschange|` the client gives the new forme the
     first ability it lists, which the stream never showed (a Mega Scizor that reverts at its faint showed
     Swarm where truth had Technician). When the forme lists more than one ability the view reports
     `ability: null` until a `-ability` line names one. A forme with one ability (Mega Charizard Y) still
     reports it.
   - (b) *A transformer's ability.* The client gives a transformer the target's ability, empty when never
     shown, and the view fell back to the transformer's own, which is wrong for Imposter. It is now null
     until shown, reset when the transformer switches out, and a copied ability is `original: false`.
   - (c) *Two entries of one name* (an Illusion disguise and the real Pokémon it imitates, or a
     Terastallized Morpeko). The state of the merged entry comes from the client's active Pokémon, even
     when that is the earlier entry; the moves of both are kept. Without this the old `oppHp` and
     `boosts` checks failed in Illusion games, which the smoke sample does not reach.
   - (d) *A fainted entry of a name.* A faint is shown under the name, so a faint on either entry holds
     for the merged entry unless that entry is the active Pokémon. A merged entry's Tera type is null only
     when the merged entry itself is fainted, so a fainted disguise does not wipe a live Pokémon's type.

7. **How the samples were taken.** Besides the smoke tier, the checks were run over seeded random-battle
   games 0 to 649 (seeds 61000 + g), `gen9ou` games 0 to 19 and ND AG games 0 to 19, each against truth,
   after every fix. The first larger samples found what 160 games had not (points 5 and 6); the last
   run of each was clean: 650 games, 20 and 20, no mismatch and no error. These samples are not part of
   the tests. The pinned numbers of game 0 in `packages/testkit/test/tracker.test.ts` (ended, 45 turns,
   52 decisions, 479 lines, 46 compared positions) did not change: the new checks change neither the
   play nor which positions are compared.

8. **Quirks of the client that were found.**
   - A Terastallized Morpeko is held twice. `-terastallize` rewrites the Pokémon's search id with its slot
     letter, so a later switch-in finds no match and adds a second entry; one entry keeps the Tera type
     and is never marked fainted. The tracker merges entries by name (point 6c).
   - The client's `faints` count is too high after Revival Blessing: it never goes down. The tracker
     counts the fainted entries instead.
   - After a forme change the client's ability is a guess (point 6a).
   - Illusion adds a phantom entry: without a request the client does not use its Illusion path, so the
     disguise is an entry and the reveal adds the real Pokémon.
   - Greninja-Bond, Rockruff-Dusk and Terapagos are shown by their base forme at first (point 5f).
   - A Sleep Talk or Metronome call is also remembered by the client for its PP. The tracker counts a
     move use only from a `|move|` line with no `[from]`.

9. **Pinned tests that changed.** `packages/sim-adapter/test/adapter.test.ts`: the team-preview
   `toEqual` gains `field: {}`. `packages/testkit/test/tracker-check.test.ts`: the hand-built
   `PokemonTruth` and `BattleTruth` values gain `name`, `fainted`, `created` and `field`; the hand-built
   views gain the new keys (the level of `viewMon` is 80, a side gains a bench and a size); the
   expectations for a tracker with no active Pokémon gain `team`; the seven-check list test is split
   into the hazard test and a test of the order of the fifteen; the mimic volatile the tests had built
   is replaced by a slot rewritten as the simulator does it. No pinned number of the game drivers
   changed.

10. **Known latent cases.** None showed in the samples of point 7; each is true of the code today.
    - The tracker never clears the note that an item came from elsewhere, so an item regained by
      Recycle or Harvest stays `original: false`, and a second Leppa Berry from either is not allowed
      for by the `moveUses` rule (point 5g).
    - Trace, Receiver and Power of Alchemy make an ability `original: false`, as a copied ability is not
      the Pokémon's own.
    - An ability use by Dancer carries `[from] ability: Dancer` and is not counted as a move use.
    - A guessed ability that the stream later shows by a line other than `-ability` stays null: the view
      loses information and is never wrong. The same code records a guess on a `|detailschange|` even
      where the client ignores it under Illusion; the Illusion users that change forme have one ability.
    - Leppa Berry is read from truth as created and no longer held, which is also true of a berry
      knocked off or stolen; the 10 PP allowed is the cap.
    - `firstSpecies` falls back to the client's base forme when no switch, drag or replace line named a
      Pokémon. Only a team-preview entry reaches it, and the checks name it (point 5a).
    - Weather and terrain duration. In 118 of 851 weather points and 57 of 427 terrain points the
      duration truth shows was one lower than five (or eight) minus the turns since the start the lines
      give, and the cause was not found. A later wave must not assert that a start turn implies truth's
      duration without resolving this; it can check the start turn against the line it came from.

## Consequences

- The tracker's view is no longer the two active Pokémon alone. `TrackedSide.active` is still
  `team[activeIndex]`, so the checks of decision 0009 and the agents of Stage 1 read it as before.
- The fifteen checks are the gate for the tracker. A later task that changes the view must keep them
  clean over a sample like that of point 7, not only at smoke size.
- Each exception in point 5 is a place where a check says less than it could. A new one needs its cause
  named in the same way, and a case in point 10 that appears in a sample moves to point 5 or is fixed.
- Oracle agents are handed `truthOf` and so see the new fields (decision 0029).
- No error reason was added: `feed` and `viewOf` throw the same `AdapterError('protocol-exception')`,
  so section 3 of `docs/ARCHITECTURE.md` is unchanged.
- Counts. `npm run repro` at the last code commit of the wave (`4ab863a`), on the development machine
  (Windows): `repro: OK, 4 steps passed`, 52 test files and 1091 tests (51 and 998 at `f49a3e1`, the
  start of the wave), 88 preserved files matching, 109 files passing the boundary check (108 before).
  The new test file is `packages/sim-adapter/test/truth.test.ts` (7 tests); the other new tests are in
  `packages/testkit/test/tracker-check.test.ts` and `packages/tracker/test/tracker.test.ts`. No CI or
  Nightly run is named here, since a document cannot name a run of its own commit; the pull request
  names them.
- The next free decision number is 0031.
- Corrected and extended by decision 0039.
