# 0036. What the beliefs treat as evidence

Date: 2026-12-07. Status: accepted.

## Context

`beliefsOf(view, table)` (the specification, 6.6) gives, for each Pokémon of the opposing side's tracked team,
the sets it may have been built with and their weights; `sampleSets` draws one set for each. The specification
asks the builder to list the cases of "changed during the battle" it handles and the ones it leaves as "not
evidence". This record does, and records the map from a first-shown forme to the table's keys.

## Decision

1. **The start.** The sets of the species, weighted by their counts. The lookup is by the tracked `firstSpecies`,
   never the current forme, so a Pokémon that changes forme (Mimikyu, Palafin, Eiscue, Morpeko, Terapagos,
   Minior) is found. `Belief.species` is the `firstSpecies`.
2. **The map from a first-shown forme to table keys.** The table's key is the species truth gives at battle start
   (0035, point 4); for four formes the first line shows something else (0030, point 5f). A fixed map in
   `beliefs/src/beliefs.ts` (`FIRST_SHOWN_KEYS`) lists the keys a first-shown forme can stand for, and the start is
   the sets of all of them that the table holds, counts added for a set that is under two keys, then the species'
   order (count descending, then `setKey`):
   - `Greninja` -> `Greninja`, `Greninja-Bond`;
   - `Rockruff` -> `Rockruff`, `Rockruff-Dusk`;
   - `Terapagos` -> `Terapagos`, `Terapagos-Terastal`;
   - `Minior` and `Minior-Blue`, `-Green`, `-Indigo`, `-Orange`, `-Violet`, `-Yellow` -> itself and `Minior-Meteor`;
   - every other species -> itself.
   A key the table lacks is skipped (the table has no Rockruff). Only if none of the candidate keys is in the table
   does `beliefsOf` throw `AdapterError('unlisted-species', ...)`, naming the species. The red core: the
   simulator's pokedex gives the base species `Minior` the base forme `Red`, so a red-core Minior is named `Minior`
   in the protocol and `Minior-Red` is never shown; the committed table likewise has the key `Minior` and no
   `Minior-Red`. The map has no `Minior-Red` entry for that reason (the tracker check's pattern that names Red
   is wider than the stream).
3. **Evidence used** (a set that fails one of these is removed; the rest are weighted again):
   - every move the view lists for the Pokémon, which the set must have;
   - an item the view shows as `original` and with an id, held or gone, which the set must have;
   - an ability the view shows as `original`, which the set must have, with As One matched as the tracker check
     matches it (the set's `asoneglastrier` is shown as `asone`, `unnerve` or `chillingneigh`; `asonespectrier`
     as `asone`, `unnerve` or `grimneigh`);
   - a Tera type the view shows (the table's Tera types are type names, as the view's are).
4. **Not evidence, and why:**
   - an item that is not `original` (it was given, tricked, or came from elsewhere), or a gone item with no id
     (nothing says what it was);
   - an ability that is not `original` (Skill Swap, Mummy and the like);
   - an ability while the Pokémon shows a forme other than the one it was first shown as: a forme change (Mega,
     Terastallized Terapagos or Ogerpon) can give the forme's ability without it coming from elsewhere, and the
     tracker marks it `original`. Left unused, at the price of throwing away the ability evidence for such a
     Pokémon;
   - the moves of a Pokémon while the view shows it transformed, and while it lists `transform` or `mimic`
     among its moves. The tracker puts no `transform` or `mimic` in `effects` (they come from `|-start|` lines
     only), so transformation is read from what the view shows: another species than the first shown, with an
     ability that is not original or not known (`-transform` marks the ability taken). An Imposter Ditto never
     uses Transform, so its first transformation lists the copied moves without `transform`. Played games show
     that when it leaves the field the species reverts to Ditto and the moves are reset to `transform` alone
     (the ability stays not original); a later transformation then lists `transform` first and the copied
     moves after it, which the second part of the rule covers. A Ditto's set is therefore never rejected for
     copied moves, and a Mimic user keeps all its sets by its moves;
   - a Tera type shown for a Pokémon under an Illusion that is not exposed is the Illusion user's, and fits no set
     of the imitated species; it is not special-cased: the belief is marked as not fitting (point 5).
5. **No set fits.** When the evidence removes every set, the belief is the start again with `fits: false`. This
   covers a true set the sample never produced and the moves of a Zoroark listed under the Pokémon it imitates
   (Review Focus 2). It is not an error and nothing is caught.
6. **Sampling.** `sampleSets` calls `random` once for each belief, in order, and takes the first set whose
   cumulative weight exceeds the draw. The weights add up to 1 only to rounding, so a draw just under 1 that no
   cumulative sum exceeds takes the last set.
7. **Cases left:** a change the stream shows is read only through the tracker's `original` flag and, for an
   item, its id (a Knock Off that names the item is evidence through the gone item's id when it is `original`).
   No other change is read, and a move listed under an Illusion is not tested against any species but the one
   the view names.

## Consequences

- The four formes are the only ones where a first-shown forme is not the table's key; a new one in a later
  simulator is not caught by a test of its own: the belief measurement of the next task counts a Pokémon
  whose species the table does not list (a thrown `unlisted-species`) as compromised or unlisted, so it shows
  there and not silently.
- Beliefs for a Pokémon first shown as a base species that may be the other forme are broader than they need to
  be (Greninja holds the sets of Greninja-Bond too); later evidence narrows them.
- The new error reason is `unlisted-species` (`ARCHITECTURE.md`, section 3).
- The arena's list of AdapterError reasons it records as the detail (`calculator-error`, spec 6.10) gains
  `unlisted-species`. This is the one change to the arena, and spec 6.10 requires it: an agent's AdapterError is
  recorded with its own reason as the detail. The record's schema and every Stage 1 interface are unchanged. The
  later reason for a position that could not be rebuilt will be added to that list the same way.
