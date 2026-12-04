# Architecture

BattleLens is meant to become an analysis engine for Pokémon Showdown singles battles. Stage 0, which
this document describes, built only a tested foundation: six packages, their tests, a throughput
benchmark, a reproduction runner and a research sandbox. No analysis feature exists. Nothing here
estimates a hidden team or recommends anything, and nothing chooses a move apart from the random and
scripted drivers that tests and the benchmark need and, since Stage 1, the arena's agents (`random`,
`movesFirst` and the oracle `oracle-max-damage`; sections 1 and 6).

Section 6 describes what Stage 1 is planned to add. Part of the arena is built. Wave 1 of Stage 1
changed Stage 0 packages as `docs/STAGE1_SPEC.md` section 6.2 says (Ultra Burst and the format
`gen7randombattle`; decision 0018), and wave 2 added `choose` to `sim-adapter` and moved
`LegalAction` and `mulberry32` into `core`, with the player-view types (decision 0019). Wave 3 added
two packages, `agents` and `arena` (decision 0020; section 6), and wave 4 added refusals and
compromised games to the arena (decision 0021). Wave 5 added `replayGame` and determinism tests in
four formats (decision 0022). Wave 6 added the oracle interface to `arena` and a third Stage 1
package, `oracle-agents` (decision 0023). Wave 7 added paired matches and pair statistics to
`arena` (decision 0024). This document notes those changes where they apply.

## 1. What exists in Stage 0

### Repository layout

| Folder | What it holds |
| --- | --- |
| `packages/` | The nine workspace packages: six from Stage 0, `agents`, `arena` and `oracle-agents` from Stage 1 (npm workspaces, source only; decision 0003). |
| `fixtures/` | `teams/` (four handwritten fixture teams) and `golden/` (recorded expected values). |
| `bench/` | The throughput benchmark (`bench/suites/throughput/`) and its tests (`bench/test/`). Each run writes one new dated folder, under `bench/results/` unless another results folder is named on the command line. |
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
  `requestOf` (a side's own request), `truthOf` (ground truth: both teams, exact HP, effects).
- Actions: `legalActions(battle, side, view)`, type `LegalAction` (defined in `core`,
  re-exported). Each move is listed plain and then with the `mega`, `ultra` and `terastallize` variants
  the request offers, then Z-Moves, then switches. Dynamax and the X and Y Mega choices still throw
  (decision 0018).
- Teams and data: `generateTeam`, `importTeam`, `leadWith`, `teamSize`, `validateTeam`,
  `fieldableSpecies`, `moveInfo`, `speciesInfo`.
- Types: `CreateOptions`, `StepActions`, `BattleStatus`, `BattleTruth`, `SideTruth`, `PokemonTruth`,
  `MoveTruth`, `EffectTruth`, `EffectsTruth`, `BoostTable`, `StatTable`, `BattleStats`, `BaseStats`,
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
`CalcBattleStats`, `CalcEffect`, `CalcEffects` and `CalcMode`. A species or value the calculator
cannot handle makes `damageRolls` throw an `AdapterError`; a failure is never turned into zero
(section 3). Where the calculator itself answers 0 (Super Fang and Ruination, on the known-mismatch
list), that 0 is passed on. Decision 0008 has the corrections the adapter applies to the calculator's
input.

Third-party imports: `@smogon/calc`, and only here. Generation 9 only.

### `packages/tracker`

A wrapper of the Showdown protocol client. It is fed protocol lines as strings and returns a plain-data
view of what those lines have shown. It exports `createTracker`, `feed`, `viewOf` and the types
`Tracker`, `TrackedBattle`, `TrackedSide`, `TrackedPokemon` and `TrackedBoosts`. No `@pkmn/*` object
leaves the package. It has no side parameter: whose HP is exact is a property of the stream it was
fed. `feed` throws `AdapterError('protocol-exception')` when the client throws, and for three inputs the
client would drop silently: text that is not a protocol line, a line type the protocol library does
not know, and a weather it has no name for. What the client does with a line of a known type is its
own: a line naming a Pokémon the stream never showed is applied to the active one, and an HP text it
cannot read changes nothing (`packages/tracker/src/tracker.ts`, decision 0009).

Third-party imports: `@pkmn/*` (`@pkmn/client`, `@pkmn/data`, `@pkmn/dex`, `@pkmn/protocol`), and only
here. It does not import `sim-adapter` (section 2 and `docs/INFORMATION_BOUNDARIES.md`).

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
- The tracker's seven checks: `trackerMismatches`, `TRACKER_CHECKS`, `HAZARD_IDS`.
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
roll. It imports `core`, `sim-adapter`, `calc-adapter` and `arena`; from `arena` it takes types
only, which the boundary check does not enforce (`docs/INFORMATION_BOUNDARIES.md`, section 6).

Third-party imports: none.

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
| `testkit` | `core`, `sim-adapter`, `calc-adapter`, `tracker` |
| `agents` | `core` |
| `arena` | `core`, `formats`, `sim-adapter` |
| `oracle-agents` | `core`, `sim-adapter`, `calc-adapter`, `arena` |

The last three rows were added in Stage 1 (decisions 0020 and 0023); the boundary check covered 88
files at the end of wave 3 (74 before), 92 at the end of wave 4, 95 at the end of wave 5 and 101 at
the end of wave 6. A package's own
tests may import any of them.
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
| `AdapterError` | An adapter could not answer. Carries a `reason`: `unsupported-species`, `calculator-exception` or `protocol-exception`. |

A wrong argument type, such as a parsed object given to `restore`, is a plain `TypeError`.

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
- **Benchmark**, `bench/`: the throughput benchmark, run with `npm run bench:throughput`. Each run
  writes a new dated folder under `bench/results/` and refuses to write into an existing one
  (decision 0010).
- **Reproduction**: `npm run repro` runs the type-check, the smoke tests, `verify:preserved` and
  `check:boundaries`, and exits non-zero if any step failed. `npm run repro:historical` re-runs five
  preserved round-2 scripts in a temporary copy and compares their output with the output captured in
  round 2 (decision 0016). `docs/REPRODUCING.md` lists every command, what it proves, and on which
  systems it has been verified.

## 6. What Stage 1 will add

Stage 1 is planned to add an arena: a place where agents play battles against each other under rules
that keep the information boundaries honest. **Part of it is built (wave 3, decision 0020).**
`packages/agents` holds two player agents, `random` and `movesFirst`. `packages/arena` holds the game
record types and helpers (`record.ts`), the player observation (`observe.ts`) and `playGame`
(`game.ts`), the game loop. Wave 4 (decision 0021) added refusals and compromised games: an
ordinary refusal asks the refused side again (a refused action that is still listed, or any earlier
one refused at the same decision point, is not ordinary); an agent that throws or answers with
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
`pairStatistics` (requirement 7 below). Stage 0
had no arena, reconstruction, particles, beliefs, search, payoff tables, reports, CLI, neural
network, browser extension, server or network client, and still none of those except the arena
parts above exists. The requirements below were recorded before Stage 1 so that it starts from
them.

## Stage 1 arena requirements

1. Player-visible information boundaries are enforced by the agent interface itself: an agent is
   handed a player view and a request, and has no reference to the battle object.
2. Oracle experiments are explicitly separate: a different interface, a label on every record, and
   separate result files.
3. A calculator exception is never converted to zero damage, and an invalid choice is never converted
   to an ordinary valid outcome. Either one marks the game as compromised.
4. Compromised games are excluded from training datasets and reported separately in benchmarks, with
   their count.
5. Arena determinism and replay reproduction are tested in several formats, not only Gen 9 Random
   Battle.
6. Legal Tera, Mega Evolution, Z-Move and other relevant action variants are offered wherever the
   format supports them.
7. Paired matches are evaluated with pair-level statistics. (Built in wave 7: `playMatch` and
   `pairStatistics`, decision 0024.)
8. Every record stores complete version, seed, format, team, policy and dataset provenance.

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
