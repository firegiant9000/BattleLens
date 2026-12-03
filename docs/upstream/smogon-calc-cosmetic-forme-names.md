DRAFT, not filed

# Pokemon constructor throws for cosmetic forme names that pokemon-showdown uses

Package: `@smogon/calc` 0.12.0 (npm), used with `pokemon-showdown` 0.11.11.

## Summary

`new Pokemon(gen, name)` throws a `TypeError` for several species names that the Pokemon Showdown
simulator uses for cosmetic formes, for example `Gastrodon-East`, `Florges-Blue`, `Vivillon-Polar`,
`Minior-Blue`, `Alcremie-Ruby-Cream`, `Sawsbuck-Summer` and `Furfrou-Heart`. A caller that takes species
names from the simulator cannot build these Pokemon. The base species (`Gastrodon`) builds without
trouble.

## Steps to reproduce

With `@smogon/calc` 0.12.0 installed:

```js
const { Pokemon } = require('@smogon/calc');
new Pokemon(9, 'Gastrodon-East');
```

## Expected behaviour

Either a Pokemon for the forme is built (cosmetic formes share the base species' stats, types and
abilities), or the error says that the species is unknown.

## Actual behaviour

Observed on Windows, Node 22.20.0, `@smogon/calc` 0.12.0, generation 9:

```
Gastrodon-East       Cannot read properties of undefined (reading 'hp')
Florges-Blue         Cannot read properties of undefined (reading 'hp')
Vivillon-Polar       Cannot read properties of undefined (reading 'hp')
Minior-Blue          Cannot read properties of undefined (reading 'hp')
Alcremie-Ruby-Cream  Cannot read properties of undefined (reading 'hp')
Sawsbuck-Summer      Cannot read properties of undefined (reading 'hp')
Furfrou-Heart        Cannot read properties of undefined (reading 'hp')
Gastrodon            (builds)
```

`Shellos-East` throws the same way; it is a name in the simulator's data that the project did not need
to map. A name that is no species at all (`Notamon`) gives the identical message, so the error does not
tell an unknown forme from a typing mistake.

## Why it matters to a caller

The simulator names a cosmetic forme `Base-Forme`, and a team can carry such a name. A tool that reads
the species from the simulator and hands it to the calculator gets an error that does not say which name
is at fault. The project that found this measured it earlier (not re-measured for this draft): about 1.1%
of Gen 9 Random Battle team slots, and 154 failed constructions across 100 games.

## Suggested fix, and the workaround used here

A possible fix is to accept these names as aliases of the base species, or to throw an error that names
the unknown species. The maintainers will know whether cosmetic formes belong in the data.

The workaround is a table that maps each name to its base species before the calculator is called. For
Gen 9 Random Battle, the names the project found with the versions above are 39 of the 563 names its
team generator can field:

- Alcremie: Caramel-Swirl, Lemon-Cream, Matcha-Cream, Mint-Cream, Rainbow-Swirl, Ruby-Cream, Ruby-Swirl,
  Salted-Cream (8)
- Florges: Blue, Orange, White, Yellow (4)
- Gastrodon: East (1)
- Minior: Blue, Green, Indigo, Orange, Violet, Yellow (6)
- Sawsbuck: Autumn, Summer, Winter (3)
- Vivillon: Archipelago, Continental, Elegant, Garden, High Plains, Icy Snow, Jungle, Marine, Modern,
  Monsoon, Ocean, Polar, River, Sandstorm, Savanna, Sun, Tundra (17)

A mapping is used only where the simulator gives the forme and the base the same base stats, types and
abilities, and the project's test fails if the calculator learns a name, so the table stays minimal.
After the mapping, every one of the 563 names builds and answers a damage query as attacker and defender.
Furfrou is not in that table, because it is not among the names a Gen 9 Random Battle team can carry; it
was checked only in the reproduction above.

## What was tested

- Windows, Node 22.20.0, `@smogon/calc` 0.12.0, generation 9: the names above throw as shown.
- The name list and the mapping are checked by an automated test against `pokemon-showdown` 0.11.11 and
  `@smogon/calc` 0.12.0. That test passes on Windows and on Linux (Node 22).
- Not tested: other versions of `@smogon/calc`, generations other than 9 in the reproduction above, macOS,
  and other Node versions.
