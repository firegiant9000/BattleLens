const cosmetic = (base: string, formes: readonly string[]): [string, string][] =>
  formes.map((forme) => [`${base}-${forme}`, base]);

/**
 * Simulator names of cosmetic formes the calculator does not know, mapped to the base species it does
 * know. A mapping is allowed only when the simulator's data gives the two identical base stats, types
 * and abilities, which a test in testkit asserts. The same test fails for a name here that the
 * calculator has learned, so the list holds nothing it does not need.
 *
 * These are the cosmetic formes a Gen 9 Random Battle team can carry, found with @smogon/calc 0.12.0
 * and pokemon-showdown 0.11.11.
 */
export const COSMETIC_FORME_BASE: Readonly<Record<string, string>> = Object.fromEntries([
  ...cosmetic('Alcremie', [
    'Caramel-Swirl',
    'Lemon-Cream',
    'Matcha-Cream',
    'Mint-Cream',
    'Rainbow-Swirl',
    'Ruby-Cream',
    'Ruby-Swirl',
    'Salted-Cream',
  ]),
  ...cosmetic('Florges', ['Blue', 'Orange', 'White', 'Yellow']),
  ...cosmetic('Gastrodon', ['East']),
  ...cosmetic('Minior', ['Blue', 'Green', 'Indigo', 'Orange', 'Violet', 'Yellow']),
  ...cosmetic('Sawsbuck', ['Autumn', 'Summer', 'Winter']),
  ...cosmetic('Vivillon', [
    'Archipelago',
    'Continental',
    'Elegant',
    'Garden',
    'High Plains',
    'Icy Snow',
    'Jungle',
    'Marine',
    'Modern',
    'Monsoon',
    'Ocean',
    'Polar',
    'River',
    'Sandstorm',
    'Savanna',
    'Sun',
    'Tundra',
  ]),
]);
