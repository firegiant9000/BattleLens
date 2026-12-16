# Information boundaries

A Showdown battle looks different to each party that watches it. BattleLens analysis will have to work
from what a player could know, so Stage 0 keeps three viewpoints apart and keeps ground truth where
only tests can reach it. This document says what each viewpoint knows, where ground truth may be used,
and which of these rules a program enforces and which only review does.

## 1. Three observers

| | Simulator | Player | Spectator |
| --- | --- | --- | --- |
| Own team and sets | all of both teams | its own team, through its request | not given |
| Opposing team | all of it | only what the stream has revealed | only what the stream has revealed |
| Random seed | yes | no (its own seed is a salted hash and reveals neither the battle seed nor the team seeds; decision 0027) | no |
| Own HP | exact | exact | as the public stream shows it |
| Opposing HP | exact | as the stream shows it (a fraction: a percentage under the HP Percentage Mod) | as the stream shows it |
| Moves, items, abilities of the opponent | all | only those the stream revealed | only those the stream revealed |
| The log | the full log, private lines included | the protocol stream addressed to its side | the public stream |
| Implemented in Stage 0 | yes | yes | **no** |

**The simulator (omniscient).** The simulator holds both full teams, the seed, the exact HP of both
sides, every running effect and the full log, including the private line that goes with each public
line. In `sim-adapter`, `truthOf(battle)` reports the teams, HP and effects as plain data (not the
seed), `logOf(battle)` returns the full log, `snapshot(battle)` returns the whole battle as text, and
`legalActions(battle, side, 'omniscient')` reads the real state.

**A player.** A player knows its own team and its own request (`requestOf(battle, side)`, which holds
that side's private information only). It also receives the protocol stream as addressed to its side,
which `playerLogOf(battle, side)` returns. In that stream its own Pokémon's HP is exact, and the
opposing Pokémon's HP is the public version of the line, a fraction. Only moves, items and abilities
that have been revealed in play appear. `playerLogOf` does this by the simulator's own function for
splitting the log by recipient: after a `|split|pN` marker the log holds a private and a public version
of a line, and the function gives the owner the private one and the other side the public one
(decision 0009). It reads the stored log and runs no simulator code, so it also works on a restored
battle. A request is not part of the log, so `requestOf` is separate.

**A spectator.** **Not implemented and untested in Stage 0.** Nothing in `packages/`, `bench/` or
`scripts/` produces or consumes a spectator stream: the only division of the log by recipient is the
per-side one in `playerLogOf`, which takes `p1` or `p2`. In Showdown's protocol in general, a spectator
gets the public version of every line and no request, so it knows neither side's team nor exact HP.
What a spectator stream would contain in the pinned simulator version has not been checked here.

## 2. Where ground truth may be used

Ground truth means the full opposing team, the seed, exact opposing HP, and anything else a player
could not see. It is allowed only in `testkit`, in tests and in `bench/` (specification, section 7).
The functions that expose it are `truthOf` (which since decision 0030 also reports each Pokémon's
protocol name, its fainted flag, the set it was created with, and the field's effects, and since decision 0031 the simulator's numbering of each effect and status, its count of switch-ins and the move that set a partial trap), `logOf` and
`snapshot` (a snapshot string holds the whole battle, both teams included); `legalActions` with `view: 'omniscient'` reads real state too. The doc
comment of `truthOf` says it is "for tests and benchmarks, never for analysis code".

Since wave 6 (decision 0023) ground truth may also go to an **oracle agent**, through
`OracleObservation` (`packages/arena/src/oracle.ts`). Its `truth` field is `truthOf(battle)` and its
`legalActions` use the `'omniscient'` view. The arena builds it, and only for a side whose
agent has `kind: 'oracle'` (that nothing else calls `oracleObservation`, which the `arena` index
exports, is held by review); a game with an oracle on either side is labelled `oracle`, and the label
is computed by `playGame`, never passed in. A player agent still gets `PlayerObservation` and no
truth.

Since wave 8 (decision 0025) the baseline suite in `bench/` plays `oracle-max-damage`, which reads
both teams. Its games are labelled `oracle` and written to the `oracle/` results folder, apart from
the `player/` folder; the writer throws on a record whose label is not the folder's. The suite is
in `bench/`, so ground truth is allowed there (above). Its oracle rows are not a player-view result.

`rebuild` (`sim-adapter`, decision 0040) builds a battle from a description and reads nothing else. Only `payoff`
(decision 0042) imports it in a `src/`, and it is otherwise called by tests. `payoff` may reach `rebuild` and
`choose`, and `legalActions`, `statusOf`, `truthOf` and `requestOf` of a battle it rebuilt itself, and the static data
`moveInfo` and `speciesInfo` (which hold nothing of any game); it never touches
the real game's battle, its seed, its log or its record. Its exports are pinned by a test
(`packages/payoff/test/exports.test.ts`: `payoffTable`, `sampleSeed`, `SCORES`, `RULES`, `scoreTable`, `decideRow`, `LOOK_AHEAD_DEFAULTS`); that it calls those functions only on its own
battle, is held by review; that it imports no `snapshot`, `logOf` or `generateTeam` is enforced by the boundary check (`SYMBOL-IMPORT`). That no other package calls `rebuild` is held
by review too: the boundary check keeps `sim-adapter` out of the `src/` of every package not in the table. `describeTruth`
(`testkit`) reads ground truth, through `truthOf` and the requests, to make a description, and is for tests only;
it lives in `testkit` so that no package `src/` can import it.

This is why `packages/tracker` is isolated. It receives a player-view stream and nothing else, and
in `packages/*/src` only `testkit`, `arena` and `oracle-agents` and `payoff` import `sim-adapter` (`payoff` only the functions of its own rebuilt battle, above), and only
`testkit`, `oracle-agents` and `reasoning-agents` import `calc-adapter`.

Since wave 9 there are two look-ahead agents. `look-ahead` (`reasoning-agents`) reads only its player view, the
beliefs it builds from the view and the set table, and the payoff table `payoff` builds from them; no ground
truth. `oracle-look-ahead` (`oracle-agents`) is the same except that its samples come from `truth`, and it reads
`truth` for nothing but the names and created sets of the opposing team: the test "uses truth for nothing but the
created sets" (`packages/oracle-agents/test/look-ahead.test.ts`) hands the agent a guarded `truth` that allows
only those, and refuses every other read, including `in`, `keys` and property descriptors. Known gap (Illusion):
the oracle finds each tracked opposing Pokémon in `truth` by name, so under an Illusion the tracked name can be the
disguise's, and the lookup finds the namesake's created set, not the true Pokémon's. The rule that picks the row
cannot know its opponent: a `Rule` is `(table, scores, seed)` (spec 6.8), takes nothing else, and a test of
`packages/payoff/test/choose.test.ts` ("takes a table, the scores and a seed") pins that each of them takes three
arguments. That the agents pass it nothing more is by review.

`packages/player-view` (decision 0032) holds what
a player knows and imports `core` and `tracker` only: it reads the player's own request and feeds the
tracker the lines handed to that side, so it holds no ground truth. It refuses a request for another side
(decision 0039), so the other side's team cannot enter the view through a request. `packages/reasoning-agents`
(decision 0034) builds on it: a `reasoning-agents` agent feeds its own tracker through `player-view`, one
view per game, and imports `core`, `calc-adapter`, `player-view`, `beliefs` and `payoff`, never `sim-adapter` or `tracker` directly. `packages/beliefs` (decisions 0035 to 0037) imports
`core` and `player-view` only. It reads the opposing team from a view, never from the simulator, and it
is handed the set table as a value. The table is built from the simulator's own team generator with
recorded seeds: nothing is downloaded and no set is written by hand. A program outside `packages/`
(`bench/suites/sets/`) builds it, and it is committed as `fixtures/sets/gen9randombattle.json`; no package
reads it from a file, and tests, `bench/` and `scripts/` load it and pass it in. The table says how often
the generator gave each set across a sample of teams, which is public information about the format and
nothing about a particular game. A package's own tests may import any package (section 6).
`belief-max-damage` (decision 0038) reads only the view it builds from what is handed to its own side (its request and lines)
and the table passed to it. It takes what the view has seen of the opposing Pokémon's item and ability in
front of the set's own, and nothing else from outside the view.

## 3. What the tracker receives

`packages/tracker` has three functions: `createTracker()`, `feed(tracker, lines)` and
`viewOf(tracker)`. `feed` takes protocol lines as strings. The tracker never imports `sim-adapter`,
and its only `@battlelens/*` import is `core`. It has no side parameter: which side's HP is exact is a
property of the stream it was fed, not a setting. Its `TrackedPokemon` doc comment says so: for the
side whose stream it is, `hp` and `maxHp` are exact; for the other side `hp / maxHp` is a fraction.

The tracker's view holds only what the stream carried. A `testkit` driver, `runTrackerGame`, feeds it
`playerLogOf(battle, own)` lines and nothing else.

## 4. The `view` argument of `legalActions`

`legalActions(battle, side, view)` lists what a side may choose at its pending request. `view` is
`'omniscient'` or `'player'` (type `View` in `core`); any other value throws a `TypeError`. The two
differ where the request does not say whether a choice will be accepted:

- **`maybeTrapped`.** With `'omniscient'`, the real `trapped` state of the Pokémon decides: if it is
  trapped (including a trap the request reports only as `maybeTrapped`) no switch is listed. With
  `'player'`, only the request is read: if it says `maybeTrapped`, every switch is listed with
  `possiblyIllegal: true`, because the player cannot know whether the simulator will accept it.
- **`maybeDisabled`.** With `'omniscient'`, a move that a hidden effect (Imprison) disables is not
  listed. With `'player'`, the moves the request shows as usable are listed and each carries
  `possiblyIllegal: true`. Z-Moves are not flagged and are listed from the request in both views;
  that they ignore a disabled base move was read from the simulator's code and is untested (decision
  0007). The `ultra` variant (Ultra Burst, Generation 7) is flagged with its base move, as `mega` and
  `terastallize` are; this was read from the adapter's code and is untested (decision 0018).

One more difference follows from the second case: when a hidden effect disables every move, the
omniscient view lists every move slot (the simulator takes each as Struggle), which the request alone
does not show. Everything else is the same in both views. Note that `legalActions` takes the battle
handle in both cases: `view: 'player'` is a promise about what the function reads, kept by the function, and it
does not stop a caller from also holding the battle. Stage 1 requirement 1 (in
`docs/ARCHITECTURE.md`) is about closing that gap.

### The player-view interface (Stage 1)

Wave 2 of Stage 1 put the interface that an agent is handed into `core` (`packages/core/src/agent.ts`;
decision 0019): `AgentInfo`, `GameStart`, `PlayerObservation`, `PlayerAgent`, `JsonValue` and
`JsonObject`, with `LegalAction` (also in `core` now). What the types say an agent is handed
(`docs/STAGE1_SPEC.md` section 6.3) is the game's format and its own side, its own seed (a salted
hash that reveals neither the battle seed nor the team seeds, decision 0027; inferring its pair or
the teams through state kept between games is still held by review, decision 0024), the JSON text
of its own request, its legal actions listed with view `'player'`, the new lines of its own side's
stream, and the refused action when it is asked again. That is the player column of section 1 and
nothing from the simulator column.

Wave 3 built the code that hands it over (decision 0020):

- **`agents`** imports `core` only, so an agent sees core types and the `PlayerObservation` it is
  given, and has no static import of the battle, `sim-adapter` or `formats`.
- **`arena`** (`playerObservation` in `packages/arena/src/observe.ts`) hands each side only its own
  stream (`playerLogOf`), its own request (`requestOf`; `playerObservation` throws when it is
  null) and the legal actions listed with view `'player'`. It does not import `agents`; agents
  reach `playGame` as arguments.
- **`StreamRewrittenError`** guards the prefix already handed: if what was handed is not a prefix
  of the side's current stream, the observation is not built. `newLines` is the lines after that
  prefix, and the prefix grows only after the observation is built.
- **The observation is a JSON copy** (`jsonCopy`), so an agent cannot reach the arena's own objects
  through it, and a record holds copies of the caller's seed, teams, agents and provenance.
- `newLines` keeps the simulator's `|t:|` lines as the side's stream carries them. The game record
  holds no log, only a hash that drops them (decision 0020).

Wave 4 added what keeps the view when something goes wrong (decision 0021):

- **The arena's own copy of each list.** The arena keeps a JSON copy of the legal actions before the
  agent decides, so an agent that changes its observation cannot change how its answer or a refusal
  is judged. `packages/arena/test/plain-data.test.ts` checks, in four formats, that each
  observation is plain data with exactly the six fields, and since wave 8 it compares each one with
  `toStrictEqual` to its JSON copy at every depth (it was a string comparison, which a `Date` or an
  `undefined` key would pass). Its test that an agent which wrecks its observation leaves the record
  unchanged is one game (game 0) in `gen9randombattle`. `packages/arena/test/refusals.test.ts` has an
  agent that strips the flags and empties its list and still gets the ordinary re-ask. Since wave 8
  its Imprison test also reads the re-ask: it carries the updated request, and the flagged move is
  gone from the legal actions.
- **An exact answer check.** An answer counts only if it has exactly the fields of a listed action.
  Anything else, or a throw, compromises the game and nothing is submitted.
- **The stream check.** A side whose already-handed lines have changed or gone gets no observation;
  the game is compromised as `stream-rewritten`.
- **A re-ask shows the refused action** and the side's updated list and request, with an empty
  `newLines`, and only to the side that was refused. If any action refused for that side at the
  decision point is on the new list, the game is compromised instead, so re-asks are bounded.

This is enforced by tests of `observe.ts` and `playGame`, and by the boundary rows for `agents` and
`arena`. The `stream-rewritten`, `choice-refused` and `simulator-error` paths are tested only with
replaced adapter functions: no test drives a real position to them through the arena.
`stream-rewritten` has a known real mechanism that is not exercised (a delayed move such as Future
Sight that misses in a turn where nothing else moved rewrites an earlier `|move|` line).

Wave 5 added `replayGame` (decision 0022). It takes a record and no agent, so no player view is
involved: a record is ground truth about one game (a compromised record stops early), and replay
re-submits its events to the simulator. It reads only the record's format, seed, teams, events,
log hash, result and `compromised`. It is a check on a record, not a way for an agent to see
anything.

Wave 7 added `playMatch` and `pairStatistics` (decision 0024). `playMatch` passes the same two agent
instances to every game of the match. Spec 6.3 puts what an agent remembers during a game in the
function `start` returns, so an agent must keep no state across `start` calls; otherwise in game 1
of a pair the agent holds its own team from game 0 as the opponent's, and later pairs could use
earlier ones. Today's agents keep none; that is held by review, and nothing in the code enforces
it. `pairStatistics` reads finished records, which hold both teams and every
event, so it is a consumer of results like `replayGame`: it is never given to an agent, and that is
held by review, not by the boundary check. It adds no import edge (it imports `mulberry32` from
`core` and the record types), and the rows of the boundary table are unchanged.

Wave 8 added the baseline suite (`bench/suites/baseline/`, decision 0025). It runs the agents of
`agents` and `oracle-agents` through `playMatch`, so every agent is handed what its interface gives
it and nothing more. Those imports are in `bench/`, which the package table does not cover, so
nothing in the boundary check sees them. The suite's agents (`random`, `moves-first`,
`oracle-max-damage`) keep no state across `start` calls; that is still held by review. The suite
reads finished records only to count them (`pairStatistics`), as above. No test fails if an agent
reads the battle by another route.

## 5. How the tracker is checked against truth

The check is a test design, not a feature of the tracker. `runTrackerGame` in `testkit`:

1. plays a seeded random game with the simulator;
2. at each decision point feeds the tracker the new lines of `playerLogOf(battle, own)` only. It
   also checks that the lines already fed have not changed, and records a change as an error;
3. reads `viewOf(tracker)` and `truthOf(battle)` and passes both to `trackerMismatches(view, truth,
   own, history)`, a pure function that compares two plain values (and, from the first decision point
   on, the species truth gave each Pokémon, which the driver records) and returns the failed checks, or `null`
   for a position that is not compared (a side has no active Pokémon, or an active Pokémon has 0 HP).

The tracker only ever receives the stream. The truth goes into the comparison function and nowhere
else, so the tracker cannot see what it is being compared with. The first seven checks are own HP,
opposing HP, status, stat stages, weather, hazards, and that the opposing Pokémon's revealed moves are a
subset of its real moves (checked against the whole opposing team when it has an unexposed Illusion
user; decision 0009). Eight more (decision 0030) hold the whole tracked team of both sides: the team,
the counts, the level, the fainted flags, the item, the ability, the Tera type and the uses of each
move. Seven more (decision 0031) hold when things began and what is in play: the turn each active
Pokémon came in, the turn a sleep or bad poison began, the effects on the active Pokémon, the side
conditions with their layers, the terrain, the field effects and the turn the weather began: 22 checks in
all, and five more since wave 8 (decision 0042: whether a side has Terastallized, the gender, the last item, a berry eaten
and the species copied by a transformed Pokémon), 27 in all. The dates are held against a history the driver builds from the truths of successive decision points
(`TurnHistory`, `extendTurnHistory`): what is present now and was absent at the point before began at the
turn of that point, with the simulator's own numbering of each effect (`order`, `statusOrder`) and count of
switch-ins (`switchIns`) deciding whether something started again. Truth reaches all of these only as the
argument of the comparison, as for the first seven, and the history is built from it by the driver, never
by the tracker. Opposing HP is compared as a fraction, within one point. The driver returns
`{ record, errors }`, and the tests assert `errors` is empty and that each check was exercised at
least once.

The `feedFrom` option of `runTrackerGame` feeds the other side's stream while comparing as `own`. It
exists only to test that a wrong feed is caught.

## 6. What is enforced by code and what only by review

| Rule | Enforced by | How |
| --- | --- | --- |
| `pokemon-showdown` only in `sim-adapter`, `@smogon/calc` only in `calc-adapter`, `@pkmn/*` only in `tracker` | the boundary check | `scripts/check-boundaries.mjs`, rule `THIRD-PARTY` |
| `tracker` does not import `sim-adapter`; `testkit` and `oracle-agents` import both adapters, `arena` and `payoff` import `sim-adapter`, and `reasoning-agents` imports `calc-adapter` | the boundary check | table of allowed `@battlelens/*` imports, rule `PACKAGE-IMPORT`; its `src/` only. Tests may import any package |
| `agents` imports `core` only; `arena` imports `core`, `formats` and `sim-adapter` | the boundary check | the same table, rows added in wave 3 (decision 0020); `src/` only |
| `player-view` imports `core` and `tracker` | the boundary check | the same table, row added in Stage 2 wave 3 (decision 0032); `src/` only: its `src/` may not import `sim-adapter`, `calc-adapter` or `testkit`. Its tests may import any package |
| `reasoning-agents` imports `core`, `calc-adapter`, `player-view`, `beliefs` and `payoff`; it reads no ground truth | the boundary check, and review | the same table, row added in Stage 2 wave 4 (decision 0034); `belief-max-damage` (wave 6, decision 0038) is the first agent in it to import `beliefs`, and the row did not change; `src/` only. The check keeps `sim-adapter`, `tracker` and `testkit` out of its `src/`; that it calls no `truthOf`, `logOf`, `snapshot` or `generateTeam` is by review. Its tests may import any package |
| `payoff` imports `core`, `player-view` and `sim-adapter`; it reads the ground truth of no real game, only of a battle it rebuilt itself | the boundary check, a test and review | the same table, row added in Stage 2 wave 8 (decision 0042); `src/` only. The check keeps `tracker`, `calc-adapter`, `beliefs`, `arena` and `testkit` out of its `src/`, and `packages/payoff/test/exports.test.ts` pins its exports (`payoffTable`, `sampleSeed`, `SCORES`, `RULES`, `scoreTable`, `decideRow`, `LOOK_AHEAD_DEFAULTS`). Of `sim-adapter` it may reach `rebuild`, `choose`, `legalActions`, `statusOf`, `truthOf` and `requestOf` on its own rebuilt battle, and the static `moveInfo` and `speciesInfo` (rule `SYMBOL-IMPORT`: the check refuses any other value name from `sim-adapter` in its `src/`, so `snapshot`, `logOf`, `generateTeam` and `create` cannot be imported; a lexer check on the source, not runtime enforcement); that it touches no real battle, seed or record is by review. Its tests may import any package |
| `beliefs` imports `core` and `player-view`; it reads no ground truth and no file | the boundary check, and review | the same table, row added in Stage 2 wave 5 (decision 0035); `src/` only. The check keeps `sim-adapter`, `calc-adapter`, `tracker`, `arena` and `testkit` out of its `src/`; that it calls no `truthOf`, `logOf`, `snapshot` or `generateTeam` and reads no file is by review. Its tests may import any package |
| The set table is built from the simulator's generator with recorded seeds, by a program outside `packages/` | the program, a test and review | `bench/suites/sets/` (decision 0035). A test at the full tier rebuilds the table from its seeds and compares the id, so the committed file cannot drift from the program; a smaller test at every tier regenerates a slice. That no package reads the file is by review |
| A `reasoning-agents` agent keeps nothing between games | test and review | the forget test of `packages/reasoning-agents/test/agents.test.ts` (test 14 of the specification): an instance that has played game A plays game B with a record equal to a fresh instance's, and game A is checked to have had decisions. It shows that what one `start` call builds does not carry into the next game (the "fresh" instance is the same module-level agent object, so all per-game state lives inside `start`); it cannot detect state kept at module level, which remains held by review. A new agent is added to its `AGENTS` list |
| A new package cannot skip the table | the boundary check | rule `UNKNOWN-PACKAGE` |
| `packages/` opens no network connection | the boundary check, partly | rule `NETWORK`: network modules, `fetch`, `WebSocket`, `XMLHttpRequest`, `EventSource`. Not through a dependency or an alias |
| Nothing under `packages/`, `bench/` or `scripts/` has a relative import into `research/` or `experiments/` | the boundary check | rule `PRESERVED`. `research/` itself is not scanned, and a read by path is not an import (review) |
| Snapshots cross as strings | the adapter's interface and types; a cast is left to review | `snapshot` returns a string, `restore` throws a `TypeError` for anything else, `SimBattle` is opaque in its type. At run time the handle is the simulator's object, and `testkit` and `bench/` hold one, so a cast there would reach `fromJSON` |
| `tracker` receives a player-view stream only | test design and review | `feed` takes any strings and has no side parameter; the driver feeds `playerLogOf` only. See the row on `logOf` below |
| The tracker never sees the truth it is compared with | test design | `trackerMismatches` is a pure function over two values (and the history the driver took from truth), and the tracker's API cannot take a truth. The tracker gets the first forme of a Pokémon from the lines, not from truth (decision 0030) |
| The tracker's checks hold what the stream shows, with named exceptions | tests | the 27 checks in `packages/testkit/src/tracker-check.ts` (22 before wave 8, decision 0042); each exception (team preview, Illusion, Transform and Mimic, As One, a first-line forme, Leppa Berry) has its cause in a comment and a test, and decision 0030 lists them; decision 0031 names two (the eleven effect ids with no simulator volatile, which are not compared, and a sleep or bad poison date on an Illusion side, which passes when any holder's date matches) and lists the cases its checks cannot see (Baton Pass, a restart of weather, terrain or a field effect that does not lengthen it). A case in a list of latent cases is held by review until a sample shows it |
| Ground truth only in `testkit`, tests and `bench` | the boundary check for `packages/` | no package `src/` other than `testkit`, `arena`, `oracle-agents` and `payoff` may import `sim-adapter`. `bench/` and `scripts/` are not restricted by the table. Since wave 6 the arena also hands truth to an oracle agent (section 2) |
| `oracle-agents` imports `core`, `sim-adapter`, `calc-adapter`, `arena`, `player-view` and `payoff` | the boundary check | the same table, row added in wave 6 (decision 0023), `player-view` and `payoff` added in wave 9; `src/` only: its `src/` may not import `testkit`, `tracker`, `formats`, `agents` or `beliefs`. Its tests may import any package |
| `oracle-look-ahead` reads from `truth` only the names and created sets of the opposing team | a test | "uses truth for nothing but the created sets" in `packages/oracle-agents/test/look-ahead.test.ts`: a guarded `truth` refuses every other read. Under an Illusion the name can be the disguise's and the created set the namesake's (known gap) |
| A look-ahead rule cannot know its opponent | the type and a test | `Rule` is `(table, scores, seed)` (spec 6.8); `packages/payoff/test/choose.test.ts` pins that each rule takes three arguments |
| Only the arena builds an `OracleObservation` | review | `oracleObservation` is exported from the `arena` index, so any package may import it; the check does not see which function is called |
| `oracle-agents` imports `arena` for types only | review | the check allows value imports from `arena`, so `import type` is a convention (spec 6.1). Today `src/` has `import type` only |
| An oracle agent's changes to its observation change nothing in the record | tests | the observation is a `jsonCopy` and the arena judges the answer on its own copy. No test fails if the `jsonCopy` in `oracleObservation` is removed, since the parts already return fresh plain data; the test pins the visible contract (decision 0023) |
| An agent is handed only its own side's player view, and cannot change how its answer is judged | tests | `playerObservation` reads `playerLogOf`, `requestOf` and the `'player'` list; the arena judges an answer against its own JSON copy and an exact field check (decision 0021). Tests: `observe`, `plain-data`, `compromised`, `refusals`. An agent that reads the battle by another route is caught by review only (the row on `agents` below) |
| `view: 'player'` reads only the request | the function's own code | not checked by a program for callers; the caller still holds the battle |
| Nobody feeds the tracker `logOf` (the omniscient log) instead of `playerLogOf` | review | `testkit` may import both, and no check separates them. Untested: what the tracker does with an omniscient log |
| No choice is submitted to a real battle | review | nothing in the repository has a network client to do it with (decision 0011) |
| No download of replays, datasets, teams or model weights | review | the boundary check does not read dependencies, and `research/` is not scanned for `NETWORK` |
| The baseline suite keeps oracle games apart from player games | tests | `bench/test/baseline.test.ts`: a run writes `player/` and `oracle/` folders, and `writeLabelFolder` throws on a record in the wrong one (decision 0025) |
| `bench/` imports `agents`, `arena` and `oracle-agents` | nothing | the package table covers `packages/` only; `bench/` may import ground truth by design. Which agent plays is a choice in `bench/suites/baseline/suite.ts` |
| The inspect command reads a record, which is ground truth, and hands the agent none of it | tests, review | `bench/suites/inspect/inspect.ts` plays the recorded game again through `playGame`, so the agent under inspection is handed only what the arena hands any agent (a player agent a `PlayerObservation`, an oracle agent an `OracleObservation`); the record's teams and seeds go to the arena, never to the agent. The other side is a player agent that repeats recorded choices. `bench/` may read ground truth by design (decision 0045) |
| The reporting seeds (`5_000_000` and `6_000_000`) are not overlapped by any other range | a test | `bench/test/seeds.test.ts`: no two ranges overlap, and none reaches the set table's seeds (spec 6.11) |
| The look-ahead settings of a reporting run are the committed ones | a program and a test | `runLadder` throws a `TypeError` for other `K`, score or rule settings on `--seeds reporting`, and for settings given together with `agents`; `run.ts` refuses `--k`, `--score` and `--rule` there with exit 2. Both are tested in `bench/test/ladder.test.ts`. It cannot tell a choice made by looking at a result from a choice made for another reason |
| The reporting seeds are used for no choice (not a score, a rule, `K`, a rounding, an agent) | review and the record | no program can see why a change was made. Decision 0046 records the one reporting run, and the specification (6.11) says a changed agent gets a new numbered run with what changed |
| The ladder keeps oracle games apart from player games | a test | `bench/test/ladder.test.ts` ("refuses a record in the wrong folder"): `player/` and `oracle/` folders, and the writer refuses a record in the wrong one. A game with `oracle-look-ahead` on either side is labelled `oracle` (`packages/oracle-agents/test/look-ahead.test.ts`) |
| `payoff` only rebuilds a position and plays a turn in it | review | the check pins which `sim-adapter` names it may import (rule `SYMBOL-IMPORT`) and the exports test pins what it offers, but nothing checks what it does with `rebuild`, `choose`, `truthOf` or `requestOf`. That it never reaches a real battle, a seed or a record is held by review |
| A cast of a battle handle (`SimBattle`) to the simulator's object | review | the type is opaque and the adapter's interface takes it, but at run time it is the simulator's object. A cast in `payoff`, `testkit`, `bench/` or elsewhere would reach `toJSON`, `fromJSON` and the state behind them. The boundary check does not see a cast |
| A dataset builder drops every compromised record | review | no builder exists; the rule is in `docs/ARCHITECTURE.md`, section 3 |
| An agent does not reach the battle, `sim-adapter` or the fixture teams at run time | review | the boundary check sees only static `@battlelens/*` specifiers; in `packages/` outside `test/` any import or `require()` of `module`/`node:module` and any mention of `createRequire` or `getBuiltinModule` is refused (CREATE-REQUIRE; `\u` escapes are decoded first), and a computed `import()`/`require()` is COMPUTED-IMPORT; anything beyond that is accepted under the no-untrusted-agents ruling. A file read (`node:fs`) from `agents` is not flagged |
| No wall-clock value in an assertion | review | decision 0011 |

## 7. Safety rules

These come from section 7 of the specification and apply to everything in the repository:

- No code in `packages/` may open a network connection. The boundary check looks for network modules
  and the network globals under `packages/` and fails on one.
- No code may submit, or help submit, a choice to a real battle. No script checks this. Stage 0 has no
  network client and no connection to Pokémon Showdown's servers or replay service, so there is
  nothing that could submit one.
- Do not download replays, datasets, teams or model weights. The fixture teams are handwritten, the
  simulator and tools are pinned npm and pip packages, and the replication under `research/ml` reads
  only the preserved files under `experiments/`. Review keeps it so.
- Ground truth is available only in `testkit`, tests and `bench` (section 2 above), and `tracker`
  receives only a player-view protocol stream (section 3).
