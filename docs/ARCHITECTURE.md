# Architecture

BattleLens is meant to become an analysis engine for Pokémon Showdown singles battles. Stage 0, which
sections 1 to 5 describe, built only a tested foundation: six packages, their tests, a throughput
benchmark, a reproduction runner and a research sandbox. Stage 1 added an arena with scripted agents
(section 6). Stage 2 added agents that see only a player's view, hold beliefs about the opposing sets
and look one turn ahead, and measured them in a ladder (section 7). No analysis feature for a user
exists. Nothing here recommends anything to a user, and nothing submits a choice to a real battle.
Nothing chooses a move apart from the random and scripted drivers that tests and the benchmark need
and the arena's agents (sections 6 and 7).

Section 6 describes what Stage 1 built and the requirements it was held to. Wave 1 of Stage 1
changed Stage 0 packages as `docs/STAGE1_SPEC.md` section 6.2 says (Ultra Burst and the format
`gen7randombattle`; decision 0018), and wave 2 added `choose` to `sim-adapter` and moved
`LegalAction` and `mulberry32` into `core`, with the player-view types (decision 0019). Wave 3 added
two packages, `agents` and `arena` (decision 0020; section 6), and wave 4 added refusals and
compromised games to the arena (decision 0021). Wave 5 added `replayGame` and determinism tests in
four formats (decision 0022). Wave 6 added the oracle interface to `arena` and a third Stage 1
package, `oracle-agents` (decision 0023). Wave 7 added paired matches and pair statistics to
`arena` (decision 0024). Wave 8 added the baseline suite to `bench/` (decision 0025) and closed
Stage 1. This document notes those changes where they apply.

## 1. What exists in Stage 0

### Repository layout

| Folder | What it holds |
| --- | --- |
| `packages/` | The thirteen workspace packages: six from Stage 0, `agents`, `arena` and `oracle-agents` from Stage 1, `player-view`, `reasoning-agents`, `beliefs` and `payoff` from Stage 2 (npm workspaces, source only; decision 0003). |
| `fixtures/` | `teams/` (four handwritten fixture teams) `golden/` (recorded expected values) and `sets/` (the committed set table, decision 0035). |
| `bench/` | The throughput benchmark (`bench/suites/throughput/`), the baseline suite (`bench/suites/baseline/`), the ladder suite (`bench/suites/ladder/`), the set table program (`bench/suites/sets/`), the belief measurement (`bench/suites/beliefs/`), the look-ahead failure measurement (`bench/suites/look-ahead-failures/`), the inspect command (`bench/suites/inspect/`), the seed ranges they share (`bench/suites/shared/seeds.ts`) and their tests (`bench/test/`). Each run writes new dated folders, under `bench/results/` unless another results folder is named on the command line. |
| `scripts/` | Node programs: `repro.mjs`, `repro-historical.mjs` with `historical-normalize.mjs`, `check-boundaries.mjs`, `verify-preserved.mjs`, `write-format-support.mjs`. Tests of the first four are in `scripts/test/`. |
| `research/` | The research track. `research/ml/` holds one Python replication of a round-2 result. Isolated from everything else. |
| `models/` | `registry.json`, an empty list. |
| `experiments/` | Three rounds of earlier experiments, preserved exactly and read-only (decision 0002). |
| `docs/` | This file, `INFORMATION_BOUNDARIES.md`, `REPRODUCING.md`, `EXPERIMENT_LOG.md`, `FORMAT_SUPPORT.md` (generated), `decisions/` (numbered records) and `upstream/` (two unfiled issue drafts). |
| `.github/workflows/` | `ci.yml` and `nightly.yml`. |

CI runs the Node checks on `windows-latest` and `ubuntu-latest` (Node 22). The Python replication is
supported and tested on Linux only. `docs/REPRODUCING.md` has the state of each command.

### `packages/core`

Shared types, the error classes and the small helpers every other package uses. It imports no
`@battlelens/*` package and no third-party package. It exports (from `packages/core/src/index.ts`):

- Types: `FormatId`, `SideId`, `View`, `Seed`, `Action`, `MoveModifier`, `ResultManifest`,
  `ResultManifestInput`, `AdapterErrorReason`.
  `MoveModifier` is `'mega'`, `'zmove'`, `'ultra'` or `'terastallize'`; `ultra` (Ultra Burst, written
  `move N ultra`) was added in Stage 1 (decision 0018).
- Also in Stage 1 (decision 0019): the type `LegalAction` (moved here from `sim-adapter`, which
  re-exports it) and the player-view types `JsonValue`, `JsonObject`, `AgentInfo`, `GameStart`,
  `PlayerObservation` and `PlayerAgent` (`packages/core/src/agent.ts`, type-only; `agents` implements
  `PlayerAgent` and `arena` builds `PlayerObservation`, decision 0020).
- Functions and constants: `toFormatId`, `toSeed`, `opponentOf`, `actionToChoice`, `SIDE_IDS`, `VIEWS`,
  `buildResultManifest`, and `mulberry32` (the seeded generator, moved here from `testkit`, which
  re-exports it; decision 0019).
- Error classes: `AdapterError`, `IllegalChoiceError`, `SimulatorError` (section 3).

Third-party imports: none.

### `packages/formats`

The registry of supported formats and its support levels. It exports `FORMATS`, `SUPPORT_LEVELS`,
`LEVEL1_CRITERIA`, `getFormat`, `registryProblems`, `renderFormatSupport` and the types `FormatEntry`,
`SupportLevel`, `SupportLevelInfo`, `Level1Criterion`, `Level1CriterionId` and `TeamSourceKind`.
`docs/FORMAT_SUPPORT.md` is generated from `packages/formats/src/registry.ts`; read it for the level of
each format. This document does not restate them.

Third-party imports: none.

### `packages/sim-adapter`

The only package that talks to the Pokémon Showdown simulator. It wraps a battle in an opaque handle
and exposes plain functions. It exports (from `packages/sim-adapter/src/index.ts`):

- The handle: type `SimBattle`.
- Battle control: `create`, `step`, `choose`, `snapshot`, `restore`, `reseed`, `statusOf`. `choose(battle,
  side, action)` submits one side's choice and runs the turn once every side that has to act has chosen;
  it was added in Stage 1 so a refused side can be asked again (decision 0019). `step` is unchanged.
- Reading a battle: `logOf` (the omniscient log), `playerLogOf` (the lines addressed to one side),
  `requestOf` (a side's own request), `truthOf` (ground truth: both teams, exact HP, effects, each
  Pokémon's name, fainted flag and the set it was created with, and the field's effects; decision 0030;
  and the simulator's start order of each effect and major status (`order`, `statusOrder`), the times a
  Pokémon has been switched in (`switchIns`) and the move that set a partial trap (`source`); decision
  0031). `truthOf` gained fields in wave 7 for `rebuild`, all additive: on an effect its `stage`,
  `time`, `startTime`, `trueDuration` and `by`; on a Pokémon its status state, ability state, turns active,
  last item, last move, types, Illusion, `baseSpecies`, `transformedInto` and Tera state, among others; on a
  side `pokemonLeft` and `totalFainted`; on the battle its `format` (decision 0040, point 3).
- Rebuilding a position: `rebuild(description)` builds a new battle at a move request for both sides from a
  `PositionDescription` (type, also exported). It reads only its argument, takes no snapshot or other battle,
  handles singles only, and throws a `SimulatorError` for every failure (a malformed description, a position
  that is not an ordinary move request, a state it has no rule for); it never returns a battle with part of the
  description left out. `REBUILD_EFFECTS` lists every effect id it can set. `isDeadEnd(battle)` is true on
  the position `rebuild` can leave after the last listed opposing Pokémon faints (the battle not ended, a side's
  active Pokémon fainted, and that side's request not a forced switch), which a look-ahead must treat as a leaf;
  an ordinary forced switch is not one. Decision 0040 gives what it sets and its gaps; decision 0041 how faithfully it plays the next turn.
- Actions: `legalActions(battle, side, view)`, type `LegalAction` (defined in `core`,
  re-exported). Each move is listed plain and then with the `mega`, `ultra` and `terastallize` variants
  the request offers, then Z-Moves, then switches. Dynamax and the X and Y Mega choices still throw
  (decision 0018).
- Teams and data: `generateTeam`, `importTeam`, `leadWith`, `teamSize`, `validateTeam`,
  `fieldableSpecies`, `moveInfo`, `speciesInfo`.
- Types: `CreateOptions`, `StepActions`, `BattleStatus`, `BattleTruth`, `SideTruth`, `PokemonTruth`,
  `MoveTruth`, `CreatedSet`, `EffectTruth`, `EffectsTruth`, `BoostTable`, `StatTable`, `BattleStats`, `BaseStats`,
  `MoveInfo`, `SpeciesInfo`.

`fieldableSpecies` mirrors only `gen9randombattle`; Generation 7 teams come from `generateTeam`, which
uses the format's own generator (a known gap, decision 0018).

Third-party imports: `pokemon-showdown`, and only here. The adapter's one import from inside that
package is `pokemon-showdown/dist/sim/battle.js`, for the function that divides a log by recipient
(decision 0009). Singles only.

### `packages/calc-adapter`

Damage rolls from `@smogon/calc`, for a position described in plain data. It exports `damageRolls`,
`calcSpeciesName`, `supportsSpecies`, `normaliseDamage`, `COSMETIC_FORME_BASE` and the types
`DamageQuery`, `DamageRolls`, `CalcPokemon`, `CalcSide`, `CalcField`, `CalcStats`, `CalcBoosts`,
`CalcBattleStats`, `CalcEffect`, `CalcEffects` and `CalcMode`. Decision 0032 added `moveCategory` and its type `MoveCategory` (a
move's category in the calculator's data), `maxHpOf` (the maximum HP the calculator computes) and the
`statsGiven` flag of `CalcPokemon` (a Pokémon described by its stats, which takes the path a transformed
one takes). A species or value the calculator
cannot handle makes `damageRolls` throw an `AdapterError`; a failure is never turned into zero
(section 3). Where the calculator itself answers 0 (Super Fang and Ruination, on the known-mismatch
list), that 0 is passed on. Decision 0008 has the corrections the adapter applies to the calculator's
input.

Third-party imports: `@smogon/calc`, and only here. Generation 9 only.

### `packages/tracker`

A wrapper of the Showdown protocol client. It is fed protocol lines as strings and returns a plain-data
view of what those lines have shown. It exports `createTracker`, `feed`, `viewOf` and the types
`Tracker`, `TrackedBattle`, `TrackedSide`, `TrackedPokemon`, `TrackedBoosts`, `TrackedItem` and
`TrackedAbility`, `TrackedEffect`, `TrackedCondition` and `TrackedFieldEffect`. A side's view lists its
whole team (`team`, `activeIndex`, `size`, `faintedCount`), and a Pokémon's lists its level, fainted flag,
first forme, item, ability, Tera type and the uses of each move (decision 0030). It also gives the turn
each thing began (decision 0031): a Pokémon's `enteredTurn`, `statusBegan` (sleep and bad poison) and
`effects`, a side's `conditionStates` (each condition with its layers), and the battle's `weatherBegan`,
`terrain` and `fieldEffects`. No `@pkmn/*` object
leaves the package. It has no side parameter: whose HP is exact is a property of the stream it was
fed. `feed` throws `AdapterError('protocol-exception')` when the client throws, and for four inputs the
client would drop silently: text that is not a protocol line, a line type the protocol library does
not know, a weather it has no name for, and a terrain or field effect it has no name for. What the client does with a line of a known type is its
own: a line naming a Pokémon the stream never showed is applied to the active one, and an HP text it
cannot read changes nothing (`packages/tracker/src/tracker.ts`, decision 0009).

Third-party imports: `@pkmn/*` (`@pkmn/client`, `@pkmn/data`, `@pkmn/dex`, `@pkmn/protocol`), and only
here. It does not import `sim-adapter` (section 2 and `docs/INFORMATION_BOUNDARIES.md`).

### `packages/player-view`

What one player knows after each observation (decision 0032). `createPlayerView(start)` takes a
`GameStart` and returns a function that takes one `PlayerObservation` and returns a `PlayerView`: the
format, side and tracked turn, the request kind, the player's own team and active request, the legal
actions as the observation lists them, and the `TrackedBattle` of the side's own stream (both sides). The own team and the
active request are read from the request text by `readRequest`, which also reads the request's `side.id`
and refuses a Pokémon whose ident is on the other side; `createPlayerView` refuses a request for another
side before the tracker takes a line (decision 0039). The opposing side comes from a `tracker`
fed the observation's new lines, which also shows the volatiles the client holds on an active Pokémon, except those the view holds elsewhere (the species, the Tera type, the item) (decision 0039). It exports `createPlayerView`, `readRequest` and the types `PlayerView`,
`OwnPokemon`, `OwnMove`, `OwnRequest`, `ActiveRequest` and `RequestKind`. The request does not give a
benched Pokémon's PP, a locked move's PP, the stats in effect of a transformed Pokémon or a fainted
Pokémon's maximum HP. The view holds `null` for the PP and the maximum HP, and for a transformed Pokémon
the stats the request shows, which are its own. Generation 9 singles only: a request of an earlier generation or with other than one active
Pokémon throws. An observation for another format or side throws a plain `Error`, and a line the tracker
cannot read throws its `AdapterError` unchanged; no error reason was added in wave 4 (section 3).

Third-party imports: none. It imports `core` and `tracker` (section 2).

### `packages/reasoning-agents`

Agents that decide from a player's view (decisions 0033 and 0034). `explained.ts` holds `playerAgentOf`,
which turns an agent that also returns its explanation into a `PlayerAgent`, and `requireRandomBattle`
(a `start` for another format throws an `Error` naming `gen9randombattle`). `damage-rule.ts` holds
`decideByDamage(view, defenders)`, the rule of `oracle-max-damage` from a view: the plain damaging move
with the highest mean damage over a weighted list of guesses at the opposing Pokémon, the lowest slot on a
tie, never a gimmick; and `hpFromFraction`. `max-damage.ts` holds `maxDamage`, which makes one
`player-view` per game, feeds its own tracker through it and answers with `decideByDamage` on the single
guess `FIXED_GUESS`. It keeps nothing between games. It exports `FIXED_GUESS`, `maxDamage`,
`maxDamageExplained` and the helpers above. A tracker line it cannot read, or a query the calculator
refuses, throws, and the arena compromises the game (section 3).

`belief-max-damage.ts` (wave 6, decision 0038) holds `beliefMaxDamage(table)`, the same rule with one guess
for each set the belief of the opposing active Pokémon still holds, each with the set's weight. The set gives
the nature, EVs and IVs; the item and ability are the set's unless the view has seen otherwise (`defendersOf`).
The table is an argument, because no package reads it from a file (decision 0035); the agent names it in its
`info.datasets`. It makes one `player-view` per game, calls `beliefsOf` on every request that has an opposing
active Pokémon, and keeps nothing between games. A species that is not in the table compromises the game with
the detail `unlisted-species`. It exports `beliefMaxDamage`, `beliefMaxDamageExplained`, `defendersOf` and
`BeliefDamageExplanation`.

Third-party imports: none. It imports `core`, `calc-adapter`, `player-view` and, since wave 6, `beliefs`
(section 2); the row also lists `payoff`, which wave 8 added (the check accepts a row that names a package that
is not there). Since wave 9 it also exports `lookAhead` and `lookAheadExplained` (below).

### `packages/beliefs`

What a player may believe about the opposing team (decisions 0035 to 0037). `table.ts` holds the set table
as a value: `SetTable` (the format, the simulator version, the number of teams, the first seed, and for each
species the sets that the generator gave it, with their counts, largest first, then by `setKey`), `setKey`
(one text per distinct set), `setTableHash`, `makeSetTable` (adds the hash and the id
`sets-<format>-<first 16 characters of the hash>`) and `parseSetTable`, a strict parser. `beliefs.ts` holds
`beliefsOf(view, table)`, which gives each Pokémon of the opposing tracked team the sets it may have and
their weights (the counts, less the sets that disagree with the moves, an original item or ability, or a
Tera type the view shows); `startBelief`, the same with no evidence; and `sampleSets`, which draws one set
for each belief. A first-shown Greninja, Rockruff, Terapagos or Minior stands for every table key it can be
(decision 0036). When no set fits, the belief is the start with `fits: false`. A species the table does not
list throws `AdapterError('unlisted-species')` (section 3). The package reads no file and no ground truth:
the table is passed in.

Third-party imports: none (`node:crypto` for the hash). It imports `core` and `player-view` (section 2).

The table is built by a program outside `packages/`, `bench/suites/sets/` (`npm run bench:sets`): it
generates 200,000 teams from recorded seeds with the simulator's own generator and counts, for each species,
the set each Pokémon was created with. The result is committed as `fixtures/sets/gen9randombattle.json`
(decision 0035). Tests, `bench/` and `scripts/` load it and hand it to the beliefs.

### `packages/payoff`

The value of each pair of actions in the position a player is in (decisions 0040 to 0043). `describe.ts` holds
`describeView(view, sets, seed)`, which turns a player's view and one set for each opposing Pokémon into a
`PositionDescription` (the type is `sim-adapter`'s, which `rebuild` takes; `describeView` itself is not exported; the
stand-ins for what a view cannot give are listed in decision 0042). Its `EFFECT_IDS` maps each effect the tracker can show to the simulator's. Supreme
Overlord's count is the one effect that is not a volatile: the description carries it as `fallen` (1 to 5,
active Pokémon only), read from the tracker's `fallen1` to `fallen5`, and `rebuild` validates it and sets the
ability state from it (decision 0043). `table.ts` holds `payoffTable(view, samples, options, seed)`, which for
each sample of sets rebuilds the position once for the columns and once for every cell, plays the turn, and
returns plain data (a refused cell, or the Pokémon of both sides after the turn), and `sampleSeed(seed,
sample)`, the seed every cell of a sample shares (decision 0042). It exports `payoffTable`, `sampleSeed` and the
types `CellOutcome`, `PayoffOptions`, `PayoffSample`, `PayoffTable` and `PokemonOutcome`. Anything thrown while
describing, rebuilding, reading the columns or playing a turn leaves as `AdapterError('position-exception')`
with the original as `cause` (section 3); nothing is skipped or defaulted.

Since wave 9 `choose.ts` turns a table into a row to play. The package index exports seven names besides the
types: `payoffTable`, `sampleSeed`, `SCORES`, `RULES`, `scoreTable`, `decideRow` and `LOOK_AHEAD_DEFAULTS` (and
the types `CellScore`, `Rule`, `ScoreTable` and `LookAheadSettings`, with the five above).

- A **score** (`CellScore`, in `SCORES` by name) is `(outcome, side) => number` in [-1, 1], where `side` is the side
  that looked ahead (the table's side): a cell does not say which side looked, and a winner is a side id, so the
  score takes the looking side as a second argument (`scoreTable` passes it). A win is 1, a loss or a refused cell is
  -1, a tie is 0. Otherwise `hp-difference` is the looking team's total HP fraction less the opposing team's, over 6
  (a fainted Pokémon counts 0); `hp-and-fainted` adds half the difference in fainted Pokémon over 6, and, because
  that sum can exceed 1 without a win, divides the non-ended value by 1.5 to stay in [-1, 1] and keep the order.
- A **rule** (`Rule`, in `RULES` by name: `mean`, `worst-case`, `half-and-half`) is `(table, scores, seed) => row`. A
  row's value is its mean over samples of the mean over columns (`mean`), of the lowest column (`worst-case`), or
  the average of the two (`half-and-half`). A row lower than another in every column of every sample is set aside
  before the maximum is taken; the rest tie only on exactly equal values, and a tie is broken by one draw of
  `mulberry32(seed)`. A row with no column in a sample, or a score that is not a finite number, is a `TypeError`.
- `decideRow(view, samples, { score, rule }, seed)` runs `payoffTable`, `scoreTable` and the rule, and returns the
  table, the scores and the row. An unknown score or rule name is a `TypeError`.
- `LOOK_AHEAD_DEFAULTS` holds the `LookAheadSettings` (`k`, `score`, `rule`) both agents use when none are given.
  `k` is 8 (decision 0043); the score and the rule are chosen by decision 0044.

### The look-ahead agents

Stage 2 wave 9. `look-ahead` (`packages/reasoning-agents/src/look-ahead.ts`; `lookAhead(table, settings)` and
`lookAheadExplained`) is a player agent: at an ordinary move request with more than one legal action it builds the
beliefs from its player view, draws `k` samples of the opposing sets with `sampleSets`, then one draw for the seed,
and plays the row `decideRow` picks. Any other request takes the first listed action, and a request with one legal
action takes it without a table. A request asked again after a refusal is decided afresh and draws again.
`oracle-look-ahead` (`packages/oracle-agents/src/look-ahead.ts`; `oracleLookAhead(settings)` and
`oracleLookAheadExplained`) is the same in every step but one: its `k` samples are all the true created sets of the
opposing Pokémon that have appeared, read from `truth` by name, and no `sampleSets` draw is made. A `k` that is not a
whole number of at least 1, or an unknown score or rule, is a `TypeError` when the agent is made. The settings are
in `info.settings`.

Third-party imports: none. It imports `core`, `player-view` and `sim-adapter` (section 2). The row is
narrower than the package: `check-boundaries` rule `SYMBOL-IMPORT` also limits the values `payoff`'s `src/` may
take from `sim-adapter` to `rebuild`, `choose`, `legalActions`, `statusOf`, `truthOf`, `requestOf`, `moveInfo` and
`speciesInfo` (types are free), so it cannot reach `snapshot`, `logOf`, `generateTeam` or `create`. It may read the ground
truth of a battle it rebuilt itself, and of no other. `PACKAGE-IMPORT` is the rule that enforces the package row.

### `packages/testkit`

Test and benchmark support. It is the one package that may import the three adapters, which is why it
may hold ground truth. It exports:

- Seeded randomness and sample sizes: `mulberry32` (re-exported from `core`), `seed4`,
  `randomTeam`, `currentTier`, `tierSize`, type `Tier`.
- Fixture teams: `FIXTURE_TEAM_IDS`, `fixtureTeam`, `loadFixtureTeams`.
- Game drivers: `randomActions`, `randomPlayout` (random play for both sides) and `runTrackerGame`
  (random play with a tracker fed one side's stream and compared with truth).
- The calculator differential: `runDifferential`, `differentialProblems`, `parseKnownMismatches`,
  `totalCounters`.
- The tracker's 27 checks (seven of decision 0009, eight of decision 0030, seven of decision 0031, and five of wave 8,
  decision 0042: `teraUsed`, `gender`, `lastItem`, `ateBerry`, `transformedInto`):
  `trackerMismatches`, `TRACKER_CHECKS`, `HAZARD_IDS`, `EFFECT_IDS`, and the types `TruthHistory` and
  `TurnHistory` for its optional fourth parameter, with `EMPTY_TURN_HISTORY` and `extendTurnHistory`.
- `describeTruth(battle, lookingSide, seed)`: a `PositionDescription` read from ground truth (both whole teams
  with their created sets, exact HP, and `exact` on every effect and status), for tests and benchmarks of
  `rebuild`. It throws unless both sides have an ordinary move request.
- The record and option types of those drivers and checks.

Third-party imports: none. Its dependencies are the other four `@battlelens/*` packages named above.
No package's `src/` may import `testkit`: no row of the table in section 2 lists it. Tests, `bench/`
and `scripts/` are not covered by that table.

### `packages/agents`

Stage 1 player agents (decision 0020). It exports `random` and `movesFirst`, both of type
`PlayerAgent` from `core`. It imports `core` only.

Third-party imports: none.

### `packages/arena`

Stage 1 game record and loop (decisions 0020 and 0021). Once the battle
exists, no simulator, adapter or agent fault leaves `playGame`: the game stops with a record whose
`compromised` is set (a refusal that is not ordinary, an agent fault, a simulator error or a
rewritten stream). It throws for the format lookup, `create` and an agent's `start`, and when the
caller's seed, teams, provenance or agent info is not JSON data and the record cannot be built
(configuration errors). It exports:

- Record helpers: `choiceToAction`, `logHashOf`, `provenanceOf`, `sameAction`.
- Record types: `GameRecord`, `GameEvent`, `GameLabel`, `Compromise`, `CompromiseReason`,
  `Provenance`, `RecordAgent`, `RecordTeam`, `TeamSource`.
- The player observation: `playerObservation`, `jsonCopy`, `StreamRewrittenError`, type `SideStream`.
- The oracle interface (wave 6, decision 0023; `oracle.ts`, `observe.ts`): `oracleObservation` and
  the types `OracleObservation`, `OracleAgent` and `Agent` (`PlayerAgent | OracleAgent`).
  `OracleObservation` has `format`, `side`, `request`, `legalActions` (view `'omniscient'`),
  `newLines` and `truth` (a `BattleTruth`), and no `refused` field. An `OracleAgent` has
  `kind: 'oracle'`, `info` and `start(game)`, which returns a function from an observation to an
  action. `PlayGameOptions.agents` takes an `Agent` per side, and `playGame` labels the record
  `oracle` when either side's agent is one.
- The loop: `playGame` and type `PlayGameOptions`.
- Replay (wave 5, decision 0022): `replayGame`.
- Paired matches (wave 7, decision 0024; `match.ts`, `statistics.ts`): `playMatch`, which plays each
  pair of one battle seed and one pair of teams twice with the agents swapped and the teams on their
  sides, and returns two records per pair in order; `agentSeed`, the rule that gives each side of
  each game its own 32-bit seed; `pairStatistics`, which scores one agent over the complete pairs,
  counts incomplete pairs and compromised games, and gives the mean pair score with a 95% bootstrap
  interval; and the types `MatchPair`, `PlayMatchOptions` and `PairStatistics`.

Third-party imports: none. It imports `core`, `formats` and `sim-adapter`.

### `packages/oracle-agents`

Stage 1 oracle agents (decision 0023). It exports `oracleMaxDamage` (`oracle-max-damage`), an
`OracleAgent` for Generation 9 that plays the plain damaging move with the highest mean calculator
roll. Since wave 9 it also exports `oracleLookAhead` and `oracleLookAheadExplained` (`oracle-look-ahead`, see the
look-ahead agents below), and the types `ExplainedOracleAgent` and `OracleLookAheadExplanation`. It imports `core`,
`sim-adapter`, `calc-adapter`, `arena`, `player-view` and `payoff`; from `arena` it takes types
only, which the boundary check does not enforce (`docs/INFORMATION_BOUNDARIES.md`, section 6).

Third-party imports: none.

### The baseline suite (`bench/suites/baseline/`)

Wave 8, decision 0025. It is not a package: it lives in `bench/`, so the package import table does
not cover it. `npm run bench:baseline` plays three matches in `gen9randombattle`, in this order:
`moves-first` against `random`, `oracle-max-damage` against `moves-first`, and `oracle-max-damage`
against `random`. Each is 200 pairs by default (`--pairs`). The first agent of each match is the one
scored. Every match uses the same pairs: pair `k` has battle seed `seed4(1_000_000 + k)` and two
generated teams. It writes `player/` and `oracle/` folders under the results folder, each with
`manifest.json`, `games.jsonl` and `summary.json`, and refuses an existing folder before it plays.
`summary.json` holds `pairStatistics` per match, with compromised games by reason and by side.
`bench/suites/baseline/suite.ts` has the code and `run.ts` the command line. The command is in
`docs/REPRODUCING.md`.

### The ladder suite (`bench/suites/ladder/`)

Stage 2 wave 4, decision 0034. Also in `bench/`, so the import table does not cover it. `npm run
bench:ladder` plays the matches of the ladder of the specification (6.12) that exist so far: `max-damage`
against `moves-first` and against `oracle-max-damage`, and, since wave 6 (decision 0038), `belief-max-damage`
against `max-damage`, `moves-first` and `oracle-max-damage`: five matches, 1,000 pairs each by default; since
wave 9 also the six look-ahead matches of the specification, `look-ahead` and `oracle-look-ahead` each against
`belief-max-damage`, `moves-first` and `oracle-max-damage`, 200 pairs each: eleven matches in all.
`ladderAgents(table)` takes the set table as an argument and `RunLadderOptions.table` is required; the
command loads the committed table file, and the manifest records its id as `table` beside `salt` on every
run, with or without a `belief-max-damage` match. The pairs come from a
seed range of `bench/suites/shared/seeds.ts` (`--seeds tuning`, the default, or `reporting`; the reporting
seeds are for the final report only). A match with more than 5% of its pairs incomplete has no statistics:
its line gives the pair counts and no figure of strength. Compromised games are counted by reason and by
detail. It writes `player/` and `oracle/` folders as the baseline suite does, each with `manifest.json`,
`games.jsonl` and `summary.json`. `suite.ts` has the code and `run.ts` the command line (options `--seeds`,
`--pairs`, `--matches`, `--results-dir`, `--stamp`, `--salt`, `--k`, `--score`, `--rule`). `--k`, `--score` and `--rule` tune
both look-ahead agents (default: `LOOK_AHEAD_DEFAULTS`); `run.ts` refuses them with `--seeds reporting` (exit 2),
and so does `runLadder` (a `TypeError` for settings other than the committed ones on the reporting seeds, and for
settings given together with `agents`). The manifest's `lookAhead` field holds the settings, and is `null` when
the caller supplied the agents. The command is in `docs/REPRODUCING.md`.

### The set table program and the belief measurement (`bench/suites/sets/`, `bench/suites/beliefs/`)

Stage 2 wave 5, decisions 0035 and 0037. Also in `bench/`, so the import table does not cover them.
`npm run bench:sets` builds the set table (`build.ts` the code, `run.ts` the command line; options include
`--replace` to overwrite the committed file). `npm run bench:beliefs` plays 1,000 games of the measurement
seeds, `max-damage` against `max-damage`, with an oracle side that, at every decision, compares what
`beliefsOf` gives each opposing Pokémon with the set the truth created it with, and counts the cases by turn
and the cause of every miss. It writes `oracle/<stamp>-beliefs/` with `manifest.json`, `games.jsonl` and
`summary.json` (options `--games`, `--results-dir`, `--stamp`, `--salt`). `suite.ts` has the code. The
commands are in `docs/REPRODUCING.md`.

### The look-ahead failure measurement (`bench/suites/look-ahead-failures/`)

Stage 2 wave 8, decision 0043. Also in `bench/`. `npm run bench:look-ahead-failures -- --k <K> [--games <n>]
[--results-dir <dir>]` (`--k` is required; also `--stamp` and `--salt`) plays `--games` games (300 by default) of
the measurement seeds, `belief-max-damage` against `belief-max-damage`, where the first agent also builds a payoff
table of `K` samples of its beliefs at every ordinary move request with more than one legal action and
discards it, so the games are `belief-max-damage`'s own. A throw of `payoffTable` is counted, not
stopped on. It writes `player/<stamp>-look-ahead-failures/` with `manifest.json`, `games.jsonl` and `summary.json`.
The summary holds `games`, `k`, `table`, `decisions`, `failed`, `enough`, `withinThreshold`, `decisionsPerGame`,
`msPerDecision` (mean, median and p95; a time is never in a record) and the compromised games, and
`failures`: one row for each distinct `reason`, `stage` (describe, columns, rebuild, turn, submit or other) and
`message` (the innermost cause's), with `decisions`, `firstGame` and `firstTurn`. `withinThreshold` holds when
there are at least 200 games and 6,000 decisions, no game is compromised, and the failed decisions are at most 5
in 6,000 (decision 0043). `suite.ts` has the code and `run.ts` the command line. It is a long run, never part
of `npm test`. The command is in `docs/REPRODUCING.md`.

### The inspect command (`bench/suites/inspect/`)

Stage 2 wave 10, decision 0045. Also in `bench/`. `npm run inspect -- --games <games.jsonl> --game <n> --side
<p1|p2> --decision <d> [--out <file>]` plays game `n` of a ladder or baseline `games.jsonl` again through
`playGame`, with the agent on `side` made from the record's own settings and the set table its datasets name, and
writes one JSON document: what the agent was handed at its `d`-th decision and what it decided from (the
observation, the `PlayerView`, the action, whether it took the first listed action, and what the agent's explained
form returned). The other side repeats the recorded choices. The game played again must give the record's events,
result, log hash and compromise, or the command writes nothing (exit 1). `inspect.ts` has the code and `run.ts`
the command line.

## 2. Import rules

`scripts/check-boundaries.mjs` (`npm run check:boundaries`) reads every `.ts`, `.mts`, `.cts`, `.js`,
`.mjs` and `.cjs` file under `packages/`, `bench/` and `scripts/`, and fails on a violation. It reads
tokens from a small lexer of its own, so a violating line inside a string or a comment is not a
finding. CI runs it on both operating systems, and `npm run repro` runs it as a step. Decision 0011
has the reasons.

**Third-party packages.** Each may be imported from one folder only. Subpaths and type-only imports
count, and so do tests.

| Third-party package | Only in |
| --- | --- |
| `pokemon-showdown` | `packages/sim-adapter/` |
| `@smogon/calc` | `packages/calc-adapter/` |
| `@pkmn/*` | `packages/tracker/` |

**Packages importing packages.** In a package's files outside its `test/` folder, the `@battlelens/*`
packages it may import are:

| Package | May import |
| --- | --- |
| `core` | none |
| `formats` | `core` |
| `sim-adapter` | `core` |
| `calc-adapter` | `core` |
| `tracker` | `core` |
| `player-view` | `core`, `tracker` |
| `testkit` | `core`, `sim-adapter`, `calc-adapter`, `tracker` |
| `agents` | `core` |
| `arena` | `core`, `formats`, `sim-adapter` |
| `oracle-agents` | `core`, `sim-adapter`, `calc-adapter`, `arena`, `player-view`, `payoff` |
| `beliefs` | `core`, `player-view` |
| `reasoning-agents` | `core`, `calc-adapter`, `player-view`, `beliefs`, `payoff` |
| `payoff` | `core`, `player-view`, `sim-adapter` |

The `player-view`, `beliefs` and `reasoning-agents` rows came in Stage 2 (see below); the other rows
came in Stage 1 (decisions 0020 and 0023). The boundary check covered 88 files at the end of wave 3
(74 before), 92 at the end of wave 4, 95 at the end of wave 5 and 101 at the end of wave 6, 105 at the
end of wave 7 and 108 at the end of wave 8 (the baseline suite and its test add three files). The
suite's imports of `agents`, `arena` and `oracle-agents` are in `bench/`, which the table does not
cover. A package's own tests may import any of them.
The `player-view` row came in Stage 2 wave 3 (decision 0032), after which the check covered 116 files
(`docs/REPRODUCING.md`).
The `reasoning-agents` row came in Stage 2 wave 4 (decision 0034), after which the check covered 128
files. The `beliefs` row came in Stage 2's wave 5 (decisions 0035 to 0037), after which the check covered
140 files; wave 6 (decision 0038) changed no row, and the check covered 143 files after it. The `payoff` package came in wave 8 (decisions 0040 to 0043); a row may name a package that is not there. Wave 9 added `player-view` and `payoff` to the `oracle-agents` row, and the check covered 169 files after it (162 before). Wave 10 changed no row, and the check covers 172 files at the close of Stage 2. The table above has the thirteen rows, one for each package under `packages/`.
A package folder that has no row in the table is a finding (`UNKNOWN-PACKAGE`), so a new package
needs a row in the same change. The table keeps ground truth out of `tracker` and keeps `testkit` out of everything else.

**Other rules the script checks.**

- A relative import does not leave its package folder, and no relative import leads into `research/`
  or `experiments/`.
- Nothing under `packages/` imports a Node network module (`http`, `https`, `http2`, `net`, `tls`,
  `dgram`, `dns`) or uses `fetch`, `WebSocket`, `XMLHttpRequest` or `EventSource`, directly or through
  `globalThis`, `window` or `self`.
- An `import()` or `require()` whose argument is not one string literal is a finding.
- No `catch` clause, and no function given to `.catch()`, has an empty or comment-only block.
- `payoff` may take only these value names from `sim-adapter` in its `src/`: `rebuild`, `choose`,
  `legalActions`, `statusOf`, `truthOf`, `requestOf`, `moveInfo` and `speciesInfo` (rule `SYMBOL-IMPORT`).
  Types are free; a namespace, default or side-effect import and `export *` are refused. It is a check on
  the source, not on what runs.
- A file the lexer cannot read to its end, and a symbolic link, are findings. The script does not
  report success for something it did not check.

**What the script does not check.**

- That snapshots cross package boundaries as strings. The adapter's interface and its types see to
  it (below).
- That no wall-clock value appears in an assertion. Review.
- Reads of `experiments/` that are not imports, such as a path given to `readFileSync`. Review.
- Network use through a dependency, and submitting a choice to a real battle. Nothing in the
  repository has a network client to do either with.
- A `.catch()` that swallows an error without an empty block (`.catch(() => undefined)`, a named
  function that does nothing, the second argument of `.then`). Review.
- Anything in `bench/` and `scripts/` beyond the rules that apply to every scanned folder: the
  package-to-package table applies to `packages/` only.
- Known lexer limits: `globalThis['fetch']`, aliases of `fetch`, JSX, and escapes inside an import
  specifier are not seen. A method that is itself named `fetch`, `import` or `require` is reported
  like a call.

**Snapshots cross package boundaries as strings.** `snapshot(battle)` returns the battle as a JSON
string and `restore(text)` accepts a string only; a parsed object is refused with a `TypeError`. The
reason is in the simulator. `Battle.toJSON()` returns the live `log` array, and `Battle.fromJSON()`
given a parsed object adopts that array, so the source battle and every battle restored from the
object would share one log. A string is parsed afresh each time and shares nothing (decision 0013).

The battle handle (`SimBattle`) does leave the adapter: `create` and `restore` return it, and `testkit`
and `bench/` hold one while they play a game. It is opaque in its type only. At run time it is the
simulator's own object, so a cast would reach `toJSON` and `fromJSON`. What keeps the rule is the
adapter's interface (the only functions that take a handle), the type, and the boundary check, which
stops any other package from importing the simulator. A cast is left to review.

## 3. Errors

The rules, from section 7 of the specification and decision 0011:

- Adapter functions throw typed errors and never return a substitute value. A damage query the
  calculator cannot answer is an error, never zero damage. A choice the simulator refuses is an error,
  never an ordinary outcome.
- Test and benchmark game drivers return `{ record, errors }`. They record a failure and stop that
  game; they never hide it. Tests assert that `errors` is empty (`runTrackerGame` is an example).
- No empty or comment-only `catch` block. The boundary check flags them; the other ways of swallowing
  an error are left to review (section 2).

The types, in `packages/core/src/errors.ts`:

| Type | Meaning |
| --- | --- |
| `IllegalChoiceError` | The simulator refused a choice, or accepted it without the modifier it was given. Carries `side`, `choice` and `reason`. |
| `SimulatorError` | The simulator failed, or was asked for something it cannot do (an unknown format id, a team that unpacks to nothing, a missing action in `step`). |
| `AdapterError` | An adapter could not answer. Carries a `reason`: `unsupported-species`, `calculator-exception`, `protocol-exception`, `unlisted-species` (the set table has no sets for a species the view shows) or `position-exception` (the payoff table could not describe, rebuild or play a position; the original error is the `cause`). |

A wrong argument type, such as a parsed object given to `restore`, is a plain `TypeError`.

`rebuild` throws `SimulatorError`, which carries no adapter reason. The arena's `ADAPTER_REASONS` list
(`packages/arena/src/game.ts`) is `unsupported-species`, `calculator-exception`, `protocol-exception`,
`unlisted-species` and, since wave 8 (decision 0043, as decision 0036 did for `unlisted-species`), `position-exception`.
In `answerOf`, an agent whose choose function throws anything other than an
`AdapterError` is recorded as `agent-error` with `detail: null`, so a `SimulatorError` from `rebuild` that an
agent lets escape is an `agent-error` (decision 0040, point 15). `payoffTable` wraps whatever `describeView`,
`rebuild` or the turn throws in `AdapterError('position-exception', ...)`, so a look-ahead that lets it escape
compromises the game as `calculator-error` with the detail `position-exception`. `calculator-error` therefore
means "an adapter the agent called could not answer", not only the damage calculator, and the detail says which
(spec 6.10).

**Compromised games (Stage 1, decisions 0021 and 0024).** In the arena, once the battle exists, a
failure does not leave `playGame` as a throw. The game stops and its record has `compromised` set to
one of six reasons: `agent-unlisted-action`, `choice-refused`, `calculator-error`, `agent-error`,
`simulator-error` and `stream-rewritten`. Such a game has no winner. A calculator error is never
turned into zero damage, and a refused choice is never turned into an ordinary outcome. Three things
follow.

- `pairStatistics` leaves a pair with a compromised game out of the mean and the interval, and counts
  it. It reports `compromisedGames` by reason and `compromisedBy`, the same games by whose side it
  was (`agent`, `opponent` or `arena`).
- The baseline suite counts them in `summary.json` and prints them beside each result. A compromised
  game does not make the suite fail: it exits 0 if it ran.
- **A dataset builder drops every compromised record.** No dataset builder exists yet. When one is
  written, it must drop each record whose `compromised` is not `null`.
  Nothing in the code enforces this today; it is a rule for that builder and is held by review.

## 4. The two tracks

BattleLens is organised as two tracks that share one core.

- The **application track** is what a user's analysis will come from: analysis of a position, review
  of a replayed battle. In Stage 0 it is the six packages and nothing more.
- The **research track** is where search and learning are tried out.

Research output does not reach a user-facing recommendation until it passes a promotion rule. **No
promotion rule is defined yet.** In Stage 0, the principle means only this:

- `research/` is isolated. Nothing under `packages/`, `bench/` or `scripts/` imports from it, and
  `npm run check:boundaries` fails on a relative import that leads there. Code under `research/` reads
  the preserved experiments only where a task says so, never writes there, and downloads nothing
  (`research/README.md`, decision 0012).
- `models/registry.json` is an empty list. No model, weight file or trained artifact is committed
  outside the preserved bundles under `experiments/`. Nothing on the Node side reads the registry.

The one thing in `research/` is `research/ml/`, a Python replication of a round-2 evaluator result.
It is a reproduction of old numbers on oracle features, not a validated evaluator, and it is
supported on Linux only.

## 5. Tests, tiers and reproduction

- **Smoke tier**, `npm test`: every test at a small sample size. Fast enough to run on every push.
- **Full tier**, `npm run test:slow`: the same tests at the round-2 sample sizes. Only sizes differ
  (decision 0005), with one exception: the differential test's pass rule is stricter in the full tier
  (decision 0008, point 6). A scheduled workflow (`.github/workflows/nightly.yml`) runs it.
- **Golden files**, `fixtures/golden/`: recorded expected values that tests compare against
  (`calc-unsupported.json`, `clone-fidelity.json`, `known-mismatches.json`).
- **Benchmark**, `bench/`: the throughput benchmark, run with `npm run bench:throughput`, and the
  baseline suite, run with `npm run bench:baseline`, the ladder suite, run with `npm run bench:ladder`, the set table program, run with `npm run bench:sets`, the belief measurement, run with `npm run bench:beliefs`, and the look-ahead failure measurement, run with `npm run bench:look-ahead-failures` (decision 0043). The inspect command (`npm run inspect`, decision 0045) writes one document rather than a folder. Each run of the others writes new dated folders under
  `bench/results/` and refuses to write into an existing one (decisions 0010 and 0025).
- **Reproduction**: `npm run repro` runs the type-check, the smoke tests, `verify:preserved` and
  `check:boundaries`, and exits non-zero if any step failed. `npm run repro:historical` re-runs five
  preserved round-2 scripts in a temporary copy and compares their output with the output captured in
  round 2 (decision 0016). `docs/REPRODUCING.md` lists every command, what it proves, and on which
  systems it has been verified.

## 6. What Stage 1 built

Stage 1 built an arena: a place where agents play battles against each other under rules that keep
the information boundaries honest. It was built in waves. Wave 3 (decision 0020) added
`packages/agents`, which holds two player agents, `random` and `movesFirst`, and `packages/arena`,
which holds the game record types and helpers (`record.ts`), the player observation (`observe.ts`)
and `playGame` (`game.ts`), the game loop. Wave 4 (decision 0021) added refusals and compromised
games: an ordinary refusal asks the refused side again (a refused action that is still listed, or
any earlier one refused at the same decision point, is not ordinary); an agent that throws or answers with
anything but a listed action, a refusal that is not the ordinary kind, a simulator error or a
rewritten stream ends the game with a record whose `compromised` names one of six reasons. Wave 5
(decision 0022) added `replayGame(record)` (`replay.ts`): it creates the battle from the record's
format, seed and teams, submits every event again, and returns the list of differences (an empty
list means the record replays). It compares each event's outcome (accepted, refused with the same
reason, or failed with the same message) and stops at the first that differs, then compares the log
hash, `ended`, winner and turns, and checks the last-event rules of spec 6.9 for `choice-refused`
and `failed`. It needs no agent and does not import `agents`. Wave 6 (decision 0023) added the
oracle interface to the arena and `packages/oracle-agents` with `oracle-max-damage`; a game with an
oracle agent on either side is labelled `oracle`. Wave 7 (decision 0024) added `playMatch` and
`pairStatistics`. Wave 8 (decision 0025) added the baseline suite. Stage 0 had no arena,
reconstruction, particles, beliefs, search, payoff tables, reports, neural network, browser
extension, server or network client. Of those, only the arena exists. Its agents are scripted:
`random`, `moves-first` and the oracle `oracle-max-damage`. Nothing here learns, and no agent is
claimed to be good.

## Stage 1 arena requirements

These were recorded before Stage 1. Each is now shown by tests, listed below with the numbering of
`docs/STAGE1_SPEC.md` section 7 (tests 1 to 10). The tests are under `packages/arena/test/` unless
a path says otherwise.

1. **Player-visible information boundaries are enforced by the agent interface itself:** an agent is
   handed a player view and a request, and has no reference to the battle object. Shown by
   `observe.test.ts` and `plain-data.test.ts` (every observation is plain data with six fields, in
   four formats; an agent that wrecks its observation changes nothing), and by
   `scripts/test/check-boundaries.test.ts` (the `agents` row of the table; the other two rows by the
   test that the real repository passes). An agent that reaches the battle by a route the check
   cannot see is caught by review only.
2. **Oracle experiments are explicitly separate:** a different interface, a label on every record,
   and separate result files. Shown by `oracle.test.ts` (a game with an oracle agent on either side
   is labelled `oracle`; a player agent gets no truth) and by `bench/test/baseline.test.ts` (the
   suite writes `player/` and `oracle/` folders, and the writer refuses a record in the wrong one).
3. **A calculator exception is never converted to zero damage, and an invalid choice is never
   converted to an ordinary valid outcome.** Shown by
   `packages/oracle-agents/test/calculator-error.test.ts` (a damage query the calculator really
   refuses compromises the game) and by `refusals.test.ts` and `compromised-adapter.test.ts` (an
   ordinary refusal is asked again; a refusal that is not ordinary compromises).
4. **Compromised games are excluded from training datasets and reported separately in benchmarks,
   with their count.** The count is shown by `compromised.test.ts` and
   `compromised-adapter.test.ts` (each of the six reasons), `statistics.test.ts` (left out of the
   mean, counted by reason and by side) and `bench/test/baseline.test.ts` (a faulty agent's game is
   counted in the summary and the suite still exits 0). The exclusion from datasets is a rule for a
   builder that does not exist yet (section 3).
5. **Arena determinism and replay reproduction are tested in several formats, not only Gen 9 Random
   Battle.** Shown by `determinism.test.ts` (four formats: played twice the records are equal, each
   replays, one pinned log hash per format) and `replay.test.ts`. The four hashes were produced on
   Windows. CI runs them on Windows and Linux; each wave's pull request names its runs.
6. **Legal Tera, Mega Evolution, Z-Move and other relevant action variants are offered wherever the
   format supports them.** Shown by `determinism.test.ts` (over the sample, at least one `mega` and
   one `zmove` where the format has them, one `terastallize` in each Generation 9 format, and a
   named game for `ultra`).
7. **Paired matches are evaluated with pair-level statistics.** Shown by `statistics.test.ts` (a
   known mean, incomplete pairs left out and counted, the same seed gives the same interval, no
   complete pair gives no statistic) and `match.test.ts`.
8. **Every record stores complete version, seed, format, team, policy and dataset provenance.**
   Shown by `record.test.ts` (`provenanceOf`) and `game.test.ts` (a record holds a copy of the
   provenance it was given).

**What the tests do not show.** The check of spec 7 at `4cc99a5` counted 39 clauses: 33 met and 6
partial, none unmet. The six partials were 7.1 (the boundary rows), 7.2 (the plain-data compare),
7.3 (the Imprison re-ask), 7.3 (the Imprison replay), and two clauses of 7.5. Three were closed in
this wave: the 7.2 compare (observations are now compared with `toStrictEqual` to their JSON copy),
the Imprison re-ask (the refusal test inspects it) and the Imprison replay (the record replays).
Three remained partial at that check, and decision 0026 (task S1-27) added tests for them:

- Spec 7.1: the boundary tests covered the `agents` row as the spec words it. The `arena` and
  `oracle-agents` rows were exercised only by "the real repository passes". Decision 0026 adds tests
  that show the rows flag what they forbid and pass what they allow.
- Spec 7.5, two clauses: that each game has its own generated teams, and that games differ by battle
  seed, held by construction in `packages/arena/test/helpers.ts:44-52` with no test. Decision 0026
  adds assertions over the determinism sample.

Also noted, and not counted as partial:

- Spec 7.2: the check on the key names of an observation reads the top level only.
- The suite's manifest (versions, commit) is built by `buildResultManifest`. The baseline test does
  not assert its contents.
- Spec 7.10 is a process check, not one of the 39 counted clauses: `ci.yml` runs `npm run repro` and
  `nightly.yml` runs `npm run repro:full`, each on `windows-latest` and `ubuntu-latest`. The runs for
  the branch are named in its pull request.

Long-term items, none of which has a schedule:

- Live recommendations remain possible for offline practice, local servers and other explicitly
  permitted environments. (No schedule.)
- National Dex imitation learning is undecided until historical and high-quality replay sources are
  investigated. (No schedule.)
- Stronger external agents and policy distillation are investigated once the arena and evaluation
  interfaces are mature, without requiring full reinforcement learning first. (No schedule.)
- Cross-format transfer is judged only with equal training budgets, realistic information boundaries,
  different opponent policies and actual competitive performance. (No schedule.)
- Educational ML experiments stay isolated from production recommendations. (No schedule.)

## 7. What Stage 2 built

Stage 2 built a ladder: three rungs of agents that see only a player's view, plus an oracle version of the
top rung, each measured in the arena against the rung below. It was built in ten waves (decisions 0028 to
0046; `docs/STAGE2_SPEC.md`). The four agents are `max-damage` (rung 1), `belief-max-damage` (rung 2),
`look-ahead` (rung 3) and `oracle-look-ahead` (the same rule as rung 3, handed the true sets of the
opposing team). They play `gen9randombattle` only.

New packages: `player-view` (a player's view of a position as one plain-data value), `beliefs` (the sets an
opposing Pokémon could still have), `reasoning-agents` (`max-damage`, `belief-max-damage`, `look-ahead`) and
`payoff` (one turn's payoff table, the scores and the rules). `sim-adapter` gained `rebuild`, which builds a
battle from a described position, and `tracker` a fuller tracked view. `oracle-agents` gained
`oracle-look-ahead`. The import table in section 2 has the rows. In `bench/`: the set table program, the belief
measurement, the look-ahead failure measurement, the ladder suite and the inspect command (section 1).

**Each goal of the specification (section 2) and the test that shows it.** Test numbers are those of
`docs/STAGE2_SPEC.md` section 7.

| Goal | Test | Where |
| --- | --- | --- |
| The tracker's view holds what the agents need, and every field is checked against truth | 2 | `packages/testkit/test/tracker-check.test.ts`, `packages/testkit/test/tracker.test.ts` |
| A player's view is one plain-data value built only from what the agent is handed | 1, 3 | `scripts/test/check-boundaries.test.ts` (the rows), `packages/payoff/test/exports.test.ts` (the pinned exports), `packages/player-view/test/request.test.ts`, `packages/player-view/test/view.test.ts` |
| Beliefs come from the generator and the stream, and are scored against truth | 4, 5, 6 | `bench/test/sets.test.ts`, `packages/beliefs/test/beliefs.test.ts`, `bench/test/beliefs.test.ts` (the full run is in decision 0037) |
| A battle can be built from a described position, and its fidelity has a floor | 7, 8 | `packages/sim-adapter/test/rebuild-fidelity.test.ts`, `packages/payoff/test/fidelity.test.ts`, `packages/sim-adapter/test/rebuild.test.ts` |
| The look-ahead returns a payoff table of simulator outcomes; the score is a separate function | 9, 10 | `packages/payoff/test/table.test.ts`, `packages/payoff/test/choose.test.ts` |
| The rungs and `oracle-look-ahead` exist and are measured on seeds nothing was tuned on | 12 to 17, 19, 20 | `packages/reasoning-agents/test/agents.test.ts`, `packages/oracle-agents/test/look-ahead-games.test.ts` (12, 14, 15), `packages/reasoning-agents/test/same-rule.test.ts` and `max-damage.test.ts` (13), `packages/oracle-agents/test/look-ahead.test.ts` and `bench/test/ladder.test.ts` (16), `bench/test/seeds.test.ts` and `bench/test/ladder.test.ts` (17); test 19 is `npm run repro`, the full tier in CI and `npm run bench:baseline`; test 20 is decision 0046 |
| One command shows what an agent believed and what its payoff table held | 18 | `bench/test/inspect.test.ts` |
| A failure compromises the game and is counted; the failure rate is measured first | 11, 12, 17 | `bench/test/look-ahead-failures.test.ts` (the full run is in decision 0043, run again in decision 0044, item 7), the four named failure tests of test 12, `bench/test/ladder.test.ts` |

The anti-goals have their guards in `docs/STAGE2_SPEC.md` section 7 (the second table), and
`docs/INFORMATION_BOUNDARIES.md` section 6 says which a program enforces and which rest on review.

**The reporting run.** Run 1 (decision 0046) played the eleven matches of the ladder on the reporting seeds
from a clean tree, in one process: 8 hours 21 minutes, `K` = 8, the score `hp-and-fainted` and the rule
`half-and-half` (decision 0044). No game was compromised and every pair was complete. Each rung beats the rung
below: `max-damage` against `moves-first` 0.8475, `belief-max-damage` against `max-damage` 0.5195 (interval
0.5095 to 0.5300), `look-ahead` against `belief-max-damage` 0.7525. The hard floor is met: `look-ahead`
against `moves-first` scores 0.8875, interval 0.8550 to 0.9175. Decision 0046 has every printed line. The numbers
describe these seeds and this salt, and rung 3 is a bundle (specification section 11).

**What Stage 2 does not do.** Nothing here is a user feature. BattleLens still submits no choice to a real
battle and has no network client. The known gaps of specification section 11 stand: rung 3 is a bundle, rung 2's
margin over rung 1 is small, nobody chooses who comes in at a forced switch, the opponent's unseen Pokémon and its
Terastallization are not in the look-ahead, the look-ahead is one turn, and a rebuilt position is not the real
one.

**Left open.**

- The ladder holds every match's results in memory until the end of the run and writes the folders only then. A
  run that dies late loses everything, and the remedy is to run it again. It prints `[i/n]` progress lines
  to standard error as each match finishes.
- `inspect --out`: an existing file is refused before the game is played. A file that appears between that
  check and the write is refused by the exclusive-create open (exit 2) and never replaced.
- `inspect` does not check the shape of a game record. A malformed line fails with exit 1 and a message that does
  not say what is wrong.
