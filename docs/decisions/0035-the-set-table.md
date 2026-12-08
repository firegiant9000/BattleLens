# 0035. The set table

Date: 2026-12-07. Status: accepted.

## Context

The beliefs of Stage 2 need, for each species, the sets the team generator can give it and how often (the
specification, 6.5). Wave 5 adds the package `beliefs` (its first part, S2-20, holds the table as a value with
its hash and id, and a strict parser) and, here, the program that builds the table and the table itself.

## Decision

1. **The program** is `bench/suites/sets/` (`build.ts` the code, `run.ts` the command line; the script is
   `npm run bench:sets`). For team `i` of `N` it generates a team with `generateTeam(format, seed4(firstSeed + i))`,
   creates a battle with that team on both sides, and for each Pokémon of the first side adds one count, under
   the Pokémon's species, for the set it was created with (moves sorted). The sets of a species are ordered as
   the parser requires: count, largest first, then `setKey`.
2. **The numbers.** `gen9randombattle`; `N` = 200,000 teams (1,200,000 Pokémon); seeds
   `10,000,000` to `10,199,999` (`SET_TABLE_SEED_BASE`); simulator `pokemon-showdown` 0.11.11; id
   `sets-gen9randombattle-3e1a4678a1ba8a7d`; 565 species, 6,127 sets; the file is 1,711,674 bytes, one species
   per line. The build takes about five minutes.
3. **The table is committed** (`fixtures/sets/gen9randombattle.json`). Tests, the suites and the inspect command
   all load the same file, so they measure against the same beliefs; it is small enough to keep in the
   repository; and a test at the full tier rebuilds it from its seeds and compares the id, so the file cannot
   drift from the program. No package reads it: tests, `bench/` and `scripts/` load it and pass it in.
   A smaller test at every tier regenerates a slice of the seeds and checks the committed counts are at least
   the slice's.
4. **The species key** is the `species` the simulator reports for a Pokémon of the first side right after the
   battle is created: the name the simulator shows when the battle starts. For most Pokémon this is what a
   tracked Pokémon's first shown species holds. For four formes it is not (decision 0030, point 5f): Greninja-Bond
   and Rockruff-Dusk are shown first as their base species, Terapagos-Terastal as Terapagos, and Minior-Meteor as
   the colour of its core. The key is not changed for them; the beliefs map a tracked Pokémon's first species to
   the table's keys for these four (a later task of the wave). The table has no key starting with Rockruff: no
   Rockruff is on a set in this sample. Greninja (1,286 Pokémon), Terapagos (2,251) and Minior (296) and the
   Minior colours (Blue 264, Green 267, Indigo 341, Orange 303, Violet 303, Yellow 300) are keys in their own
   right and hold the ordinary sets, next to Greninja-Bond (1,338), Terapagos-Terastal (472) and Minior-Meteor
   (474). A Pokémon first shown as Greninja may therefore be a Greninja or a Greninja-Bond (likewise Terapagos
   and Terapagos-Terastal, a Minior colour and Minior-Meteor). The map from a first-shown forme to table keys is
   one-to-many, and the beliefs (a later task) take the sets of every key the first-shown forme can stand for.
5. **Every species `fieldableSpecies` lists is in the table**, so the test's list of names that can never be on a
   set is empty.

## Consequences

- A change of the simulator's version or of its generator changes the id; the full-tier test then fails until
  the table is rebuilt with `npm run bench:sets -- --replace` and this record is updated.
- A species that is rare in the sample has few counts; the beliefs, not the table, decide how to treat that.
