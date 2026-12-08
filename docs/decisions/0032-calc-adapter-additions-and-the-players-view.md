# 0032. The calculator adapter gains three additions, and a new package holds the player's view

Date: 2026-12-06. Status: accepted.

## Context

Wave 3 of the implementation plan for Stage 2 (tasks S2-11 to S2-14, branch `stage2/player-view`, on top of
wave 2) does two things. It adds to `calc-adapter` the two exports decision 0029 asked for and a way to
describe a Pokémon by its stats, and it checks them against the simulator. It also adds the package
`player-view`: what a player knows after each observation, its own team from its request and the opposing
side from a tracker. This record gives the additions and their reasons, the counters the differential test
gained, the shape of the view, what a request does not give, the three rulings made while building it, the
scan numbers and the counts. Decision 0029, points 2 and 3, and the specification (6.2, point 4) are the
source of the additions. Decision 0031 is the record of wave 2; this one follows its form.

## Decision

1. **The three additions to `calc-adapter`** (`packages/calc-adapter/src/index.ts`), each additive:
   - `moveCategory(move)`: a move's category (`Physical`, `Special` or `Status`) in the calculator's own
     data, by id or name; an unknown move throws `AdapterError('calculator-exception')`. Reason (decision
     0029, point 2): an agent that picks the move with the most damage can leave status moves out, as
     `oracle-max-damage` does, without importing `sim-adapter`.
   - `maxHpOf(pokemon)`: the maximum HP the calculator computes for a species, level, EVs and IVs; a species
     it cannot build throws `AdapterError('unsupported-species')`. Reason (decision 0029, point 3): so an HP
     fraction can become HP.
   - `CalcPokemon.statsGiven`: a Pokémon described by its stats (specification 6.2, point 4). It takes the
     path a transformed Pokémon takes, and reads the maximum HP and the five stats from the query, in
     both modes. Without them it throws, as for a transformed Pokémon.

   The tests of `calc-adapter` import only `core`, so the checks against the simulator are in a new file,
   `packages/testkit/test/calc-stats.test.ts`.

2. **The differential test** (`packages/testkit/src/differential.ts`) gained three counters: `statsCompared`,
   `statsDifferent` and `categoryDifferent`. Each query is also run with both Pokémon described by their
   stats and compared with the query described by spread; and every attacker move's category in the
   calculator is compared with the simulator's. `differentialProblems` reports a difference in either, in
   both tiers. At the full tier both are 0. The pinned counts that changed are in
   `packages/testkit/test/differential.test.ts`, "is reproducible" (`gen9randombattle`): `statsCompared`
   went from 0 to 2 for one matchup and from 0 to 14 for five (each case reaches the stats query).
   Nothing else changed.

3. **The shape of the view** (`packages/player-view/src/types.ts`).
   `createPlayerView(start)` takes a `GameStart` and returns a function from one `PlayerObservation` to one
   `PlayerView`. The view is a JSON copy, so a caller cannot change what the next call reads.

   | Type | Holds |
   | --- | --- |
   | `PlayerView` | `format`, `side`, `turn` (the tracked turn), `requestKind`, `team` (the player's own, in the request's order), `activeRequest`, `legalActions` (as the observation lists them) and `tracked` (the `TrackedBattle` of the stream) |
   | `OwnPokemon` | `name`, `species`, `level`, `gender`, `hp` (exact, 0 when fainted), `maxHp` (`number \| null`), `fainted`, `status`, `stats` (the five stats other than HP), `moves`, `item`, `ability`, `teraType`, `terastallized`, `active` |
   | `OwnMove` | `id`, `pp`, `maxPp`; the two numbers are `null` where the request does not give them |
   | `ActiveRequest` | the active Pokémon's `moves` (in the order of the action slots, each with `disabled`), `trapped`, `maybeTrapped`, `maybeDisabled` and `canTerastallize` |

   `RequestKind` is `move`, `switch`, `preview` or `wait`. `readRequest(text)` reads the own team and the
   active request from a request's text; it is exported with the types. `createPlayerView` reads the request
   first, so a request that cannot be read throws before the tracker has taken any line, and the tracker
   is fed each observation's new lines once: a second ask after a refusal gives the updated request and
   feeds the tracker nothing. An observation for another format or side throws a plain `Error`; a line the
   tracker cannot read throws its `AdapterError` unchanged. No error reason was added.

4. **What a request does not give.** The view holds `null` or the request's own values for these, and
   nothing stands in for them.
   - The PP of a benched Pokémon's moves: `pp` and `maxPp` are `null`. The active request lists PP only for
     the active Pokémon's moves.
   - The PP of a locked move: its active entry has none, so `pp` and `maxPp` are `null`.
   - The stats in effect of a transformed Pokémon: the request shows its own, which the view gives. The
     test counts transformed Pokémon and does not compare their stats.
   - The maximum HP of a fainted Pokémon (ruling 1).

5. **Rulings made while building it.**
   1. *`OwnPokemon.maxHp` is `number | null`, `null` exactly when the Pokémon has fainted.* A fainted
      Pokémon's request condition is `0 fnt` and its `stats` carry no HP, so the request does not give the
      maximum. Its `status` is then `''`. No sentinel is used and no earlier value is carried forward.
   2. *Request flags the simulator leaves out when false are read as false:* `trapped`, `maybeTrapped`,
      `maybeDisabled` and a move's `disabled`. `terastallized: ""` is `null`. `ability` is read, not
      `baseAbility`. `teraType` and `terastallized` are required: `readRequest` reads generation 9 requests
      only, an earlier generation leaves them out and it throws. An `active` list that does not have exactly
      one entry throws (singles only).
   3. *The opposing-information test has one named exception.* The specification's test 3 ("every move, item,
      ability and Tera type it holds for an opposing Pokémon is in a line of that side's stream"), written as
      the test "everything the view holds about an opposing Pokemon is in a line that side was handed",
      accepts an ability that no
      handed line names only when it is the sole ability of a species or forme that a handed line shows for
      that Pokémon (a switch, drag, replace or detailschange line). The cause: on `|detailschange|` the
      protocol client sets the ability to the new forme's first ability (seen: Palafin to Palafin-Hero, which
      holds Zero to Hero). A forme with more than one ability never qualifies, and a test pins both limits.
      The accepted cases are counted (`abilitiesFromSoleForme`) and the count is logged beside the facts
      checked.

6. **Scans.** `packages/player-view/test/view.test.ts` plays seeded random games with an oracle agent, and
   at each decision point compares the own team with ground truth and checks every fact the view holds about
   the opposing side against the lines handed to that side. A scan outside the tests, with the same
   comparison, over `gen9randombattle` games 0 to 299: 110136 own Pokémon compared (stats compared for
   110091, 45 transformed and not compared for stats, PP compared for 66972), 335371 opposing facts checked,
   159 abilities accepted by the exception of ruling 3, 0 mismatches. At smoke size, 4 games: 1764 Pokémon
   compared, none transformed. The test file passes at the full size.

7. **Test timeouts.** Each test of `view.test.ts` that plays games has an explicit timeout of 120 s, since
   three of them failed at the full size when run alone.

## Consequences

- An agent gets one plain-data view that holds its own team exactly and the other side as its stream has
  shown it. It cannot get the opposing team's hidden facts from it, since `player-view` imports `core` and
  `tracker` only (`docs/INFORMATION_BOUNDARIES.md`, section 6).
- A later user of the view must treat `null` PP and `null` `maxHp` as unknown, and must not treat a
  transformed Pokémon's stats as its own base ones.
- The view reads generation 9 singles only. Supporting another generation means reading the requests of that
  generation, which `readRequest` refuses today.
- Counts. `npm run repro` at `38ecc47`, the last code commit of the wave (the commit after it changes documents only), on the
  development machine (Windows): `repro: OK, 4 steps passed`, 55 test files and 1185 tests (52 and 1147 at
  `dc30304`, the end of wave 2), 88 preserved files matching, 116 files passing the boundary check (109
  before). The three new test files are `packages/testkit/test/calc-stats.test.ts`,
  `packages/player-view/test/request.test.ts` and `packages/player-view/test/view.test.ts`. The wave adds
  no command. The pull request names the CI and Nightly runs, since a document cannot name a run of its own
  commit.
- The next free decision number is 0033.
- Corrected and extended by decision 0039.
