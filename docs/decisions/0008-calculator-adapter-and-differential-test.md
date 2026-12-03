# 0008. The calculator adapter, calculator coverage and the differential test

Date: 2026-12-02. Status: accepted.

## Context

S0-09 asks for `calc-adapter`, a port of round-2 Experiment G1 as a differential test with a list of
known mismatches, and a species-coverage test with a list of unsupported names. The handoff fixes the
pass rules and the thresholds. It leaves open what the adapter takes as input, how a failure is told
from an answer, how the test reaches the simulator's state through `sim-adapter`, and what to do
where G1 itself did something the specification does not describe. The tests are
`packages/calc-adapter/test/damage.test.ts`, `packages/testkit/test/calc-coverage.test.ts` and
`packages/testkit/test/differential.test.ts`; the golden files are
`fixtures/golden/known-mismatches.json` and `fixtures/golden/calc-unsupported.json`.

## Decision

1. **The adapter takes plain data.** `damageRolls(query)` is given both active Pokémon, their sides'
   conditions, the weather and the terrain as plain objects of the adapter's own types. It imports
   neither the simulator nor `sim-adapter`. The types are written so that what `truthOf` returns can
   be passed as it is; `testkit` is the only package that holds both.
2. **A failure is thrown, and the adapter decides what a failure is.** Round 2's bridge returned
   `null` when the calculator threw, and gave the calculator any name it was handed. The calculator
   ignores a name it does not know: an unknown move is built with no power. So the adapter resolves
   every name through the calculator's own data first.
   - A species the calculator lacks, after the cosmetic forme mapping of point 5, is
     `AdapterError('unsupported-species')`. It is checked before anything is built.
   - An unknown move, item, ability, nature, status, weather, terrain, Tera type or gender is
     `AdapterError('calculator-exception')` naming the value. So is anything the calculator throws,
     with its message and the original error as the cause.
   - A table lookup accepts an entry only when it carries the id that was asked for. The
     calculator's tables are plain objects, and `constructor` would otherwise be found in them.
   - Values the calculator would replace without saying so are refused: an HP that is not an integer
     of at least 1, or that is above the calculator's own maximum HP for that Pokémon (the calculator
     would use full HP); a level outside 1 to 100; Spikes without one to three layers; a boosted stat
     that is not one of the five; a damage result that is empty or not made of finite numbers.
   - The result is `{ kind: 'single', rolls }` or, for a move the calculator treats hit by hit,
     `{ kind: 'multi', hits }`.
3. **Corrected and naive mode.** `mode` is a field of the query, not a global switch as in round 2.
   `corrected` is the default. `naive` is round 2's uncorrected bridge and exists for the differential
   test. Corrected mode makes four corrections, the first three from round 2:
   - an ability whose stat change the simulator has already put into the stat stages on entry
     (Intimidate, Download, Intrepid Sword, Dauntless Shield, the four Embody Aspect abilities,
     Supersweet Syrup) is given to the calculator as Illuminate;
   - the boosted stat of Protosynthesis or Quark Drive is taken from the simulator's volatile;
   - an ability is "on" only with a Flash Fire, Slow Start or Unburden volatile;
   - new, found by the full tier: a Pokémon transformed by Imposter or Transform has the other
     Pokémon's stats at its own level, which its own set does not give. The calculator takes no stats
     directly, so the adapter gives it base stats and IVs that produce exactly the copied stats and
     the Pokémon's own maximum HP, and then compares the calculator's stats with them. A difference
     is an error. In Random Battle a Choice Scarf Ditto showed up as "Seviper against Seviper" and
     "Oinkologne-F against Oinkologne-F", 23 hits outside the roll set before the correction and
     none after. Round 2's own list has the same Oinkologne line.
4. **What `sim-adapter` gained.** All of it reads stored state or static data and runs no simulator
   event (decision 0006).
   - `truthOf`: for the active Pokémon `level`, `ability`, `nature`, `evs`, `ivs`, `boosts`,
     `status`, `hp`, `maxHp`, `gender`, `transformed` and `stats`; for an effect `layers` and
     `bestStat`; for the battle `terrain`.
   - `reseed(battle, seed)` replaces a battle's random generator. G1 gives each of twelve copies of
     one position its own random future. Decision 0006 did without this for B1b; the differential
     test cannot, because the calculator is asked once per position and the simulator twelve times.
   - `moveInfo`, `speciesInfo` and `fieldableSpecies`. The last lists every name a format's team
     generator can put on a set, by following the generator's own naming rules, together with every
     species in its set data. It answers `gen9randombattle` only, the format whose generator it was
     compared with line by line; any other format is an error, because other random formats take
     their sets from elsewhere and would get a wrong list. Gen 9 Random Battle has 563 names.
5. **Coverage.** The calculator lacks exactly 39 of the 563 names, all of them cosmetic formes of
   Alcremie, Florges, Gastrodon, Minior, Sawsbuck and Vivillon. Each is mapped to its base species in
   `packages/calc-adapter/src/formes.ts`. The test asserts that the simulator gives forme and base the
   same base stats, types and abilities, that the calculator does not know the forme itself, and
   that every one of the 563 names answers a real damage query as attacker and as defender. Nothing
   is left over, so `calc-unsupported.json` lists no name for the format. The test still fails for a
   name that is in neither place and for a listed name that builds. Formes a Pokémon takes during a
   battle are not in the enumeration; the differential test would count one the calculator lacks,
   and met none.
6. **The differential test, and where it leaves G1.**
   - Turn one is turn one. G1 sent `default` to both sides before measuring, which is the
     team-preview choice. Random Battle has no team preview, so there it played a whole turn with each
     side's first move, and G1's Random Battle cases were turn two. The port sends `default` only at
     team preview.
   - A move that is not among the attacker's legal actions is counted as not selectable. G1 tried it
     and swallowed the exception. A step that throws for a listed action is an error.
   - The calculator is asked four times per move (corrected and naive, plain and critical). An
     unsupported species is counted per damaging move, with the names, and the move is left out. Any
     other failure goes to `errors`, which the test requires to be empty.
   - The classification of a copy's log is G1's, line for line: the attacker moved, the window up
     to the defender's move, critical hit, miss, the first damage line of the defender that is not
     from an effect, and no reading when the defender moved first or switched.
   - Capped by remaining HP means the target fainted, or a Focus Sash or Sturdy that the log names
     left it at 1 HP. In both cases the calculator's highest roll has to reach the whole of the
     remaining HP. The second half is a ruling by the project owner of 2026-12-02. Without it
     Random Battle's critical hits stood at 323 of 327 in the full tier, under the bar, and all four
     were a Kricketune with Focus Sash and a Carbink with Sturdy. No other effect is read this way: a
     test shows that False Swipe, which also leaves 1 HP, is still a mismatch.
   - Sample. Random Battle: teams 50000 + 2i against 50001 + 2i, 40 matchups in the smoke tier and
     400 in the full tier. Fixture teams in Gen 9 OU and National Dex AG: every pairing of the first
     two leads of each team in the smoke tier, of all six in the full tier, each in both directions.
     That is 56 and 544 matchups. The smoke sample is part of the full sample, so a mismatch the
     smoke tier finds is one the full tier finds too.
   - The pass rule is `differentialProblems`, a function with tests of its own. A mismatch is
     identified by format, kind (`hit` or `crit`) and the matchup text. Both tiers: every mismatch
     found is listed, and naive mode has strictly fewer observations inside than corrected mode.
     Smoke: at least 95% inside over everything. Full: at least 99.0% of non-critical and of
     critical hits in each format, and every listed mismatch found. Percentages are compared as
     whole numbers.
7. **The known list** has five entries, all in Random Battle, each with its reason: Fickle Beam's
   random doubling; an intact Disguise taking the hit; Ruination; Super Fang twice. For the last
   three the calculator returns 0. That is the calculator's answer, not a failure of it, so the
   adapter passes it on and the list is the record.

## Consequences

- Measured on Windows. Linux is untested until CI runs.
  - Coverage: 563 names, 39 mapped to a base species, 0 unsupported.
  - Smoke tier: Random Battle 722 of 727 non-critical and 36 of 36 critical inside; OU 69 of 69 and
    3 of 3; National Dex AG 88 of 88 and 8 of 8; one mismatch, on the list. The file takes about
    four seconds.
  - Full tier: Random Battle 6,412 of 6,464 (99.20%) and 327 of 327; OU 961 of 961 and 59 of 59;
    National Dex AG 931 of 931 and 62 of 62; the five listed mismatches and no other. Naive mode
    has 8,205 observations inside against 8,752. No unsupported species was met and `errors` is
    empty. The file takes about 28 seconds.
- Round 2 reported 6,130 of 6,175 and 342 of 342, against 5,616 for the naive bridge. The port's
  counts are higher and not comparable digit for digit: its Random Battle cases are turn one, a
  move is tested only when it is legal, and the 39 cosmetic formes are no longer lost.
- A caller of `damageRolls` gets 0 for Super Fang and Ruination, and the full roll against an intact
  Disguise. Anything built on the adapter has to know the known list.
- Corrected mode does not handle Wind Rider under Tailwind: the simulator has already raised Attack
  and the calculator raises it again. No turn-one position reaches it, so no test covers it and
  nothing was changed. Round 2's bridge has the same gap.
- A transformed Pokémon is given to the calculator under the copied species' name. The simulator
  checks an item tied to a species (Light Ball, Thick Club, Soul Dew and the like) against the
  Pokémon's original species, so a Ditto that holds Light Ball and has become Pikachu gets no boost
  in the simulator and one in the calculator. Random Battle's Ditto holds a Choice Scarf, so no test
  reaches this and nothing was changed.
- `fieldableSpecies` depends on the body of `getForme` in the pinned simulator (pokemon-showdown
  0.11.11). A test generates 300 seeded teams and requires every name on them to be in the list.
- The upstream draft about the calculator's cosmetic forme names (handoff section 9) is not written
  here. The coverage test confirms the finding; the draft belongs to S0-15.
- In the registry, `differential` and `calculator-coverage` stay "not met" for every format until the
  full tier has passed in CI on both systems.
