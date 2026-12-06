# Stage 1 specification: the arena

Date: 2026-12-03. Status: approved by the owner on 2026-12-03. Nothing in this document is built yet.

This is the specification Stage 1 is planned and built from. It starts from the eight requirements
recorded in `docs/ARCHITECTURE.md` ("Stage 1 arena requirements") and from the defects of the round-3
arena listed in `experiments/round3/README.md`. Where it says "the builder decides", the choice is
left to whoever implements the task, and is recorded in `docs/decisions/` (next free number: 0017).

## 1. Intent

Stage 1 adds an arena: a place where agents play Pokémon Showdown singles battles against each other.
Its first job is to be a baseline that can be trusted. Paired matches between simple agents are
played, every game can be replayed exactly, and every failure is counted and never hidden. Later
stages (reconstruction, search, learned evaluators) will be measured in it, so the rules about who
sees what have to hold before anything stronger than a scripted agent exists.

Rounds 2 and 3 show what goes wrong otherwise. Their players were handed the whole battle, a failed
choice was replaced or play went on after it, a calculator failure became zero damage, and match
intervals were computed per game. Stage 1 answers each of these.

## 2. Goals, non-goals, anti-goals

**Goals**

- An agent that plays from a player's view cannot reach the battle or ground truth, and a program
  checks this.
- Oracle agents exist behind a different interface, and their games are labelled and stored apart.
- A game in which anything went wrong is marked compromised, stops, and is counted separately.
- Every game is one record that replays to the same log, in four formats.
- Paired matches are scored per pair, with an interval computed over pairs.
- Mega Evolution, Z-Moves, Ultra Burst and Terastallization are offered wherever the format has them.

**Non-goals.** Not built in Stage 1, not even as placeholders:

- Reconstruction of the opposing team, beliefs, particles, search, payoff tables, reports.
- A command-line interface beyond one `npm run` script for the baseline suite.
- Any learned policy, training, dataset or dataset writer.
- A tracker view for agents, and tracker or calculator support for Generation 7.
- Running agents in a separate process.
- Team order at team preview (an `Action` cannot express it; `default` is the only choice there),
  doubles, Dynamax, and the X and Y Mega choices.
- Raising any format's support level, and adding team sources.
- A server, a network client, or any connection to Pokémon Showdown's servers.

**Anti-goals.** Stage 1 has failed, even if it runs, when any of these is true:

- A player-view agent can read something a player could not know.
- A refused choice, an agent error or a calculator error is followed by an ordinary-looking result.
- A compromised game is counted in a win rate.
- A record cannot be replayed, or a re-run gives a different record.
- An oracle result can be mistaken for a player-view result.

## 3. Constraints

- The principles of Stage 0 stand: every mechanical number comes from the simulator or the
  calculator; analysis code sees only what a player can see; nothing fails silently; no features,
  abstractions or empty packages for later.
- `experiments/` is read-only. Nothing in it is ported or imitated.
- Stage 0 packages change only where section 6.2 says so. Their existing tests keep passing; where a
  pinned count changes, the change and its reason are recorded in a decision.
- The import rules and error rules of `docs/ARCHITECTURE.md` (sections 2 and 3) apply to new code.
- No wall-clock value appears in a record or in an assertion.
- The repository is public. No license file is added and no team is invented or downloaded; both are
  the owner's decisions.
- Work is done on `stage1/*` branches, one pull request per wave, merged by the owner.

## 4. Approaches considered

The question was where the code lives, because that decides what stops a player-view agent from
reaching the battle.

| Approach | What it gives | What it costs |
| --- | --- | --- |
| **A. Three new packages** (`agents`, `oracle-agents`, `arena`), with the import table as the guard | A player-view agent sits in a package that may import `core` only, so the existing boundary check fails the build if it reaches for the simulator adapter | Three packages and three rows in the import table |
| B. One `arena` package holding the loop and all agents | Fewer packages | That package has to import the simulator and calculator adapters, so a player-view agent sits beside `truthOf` and only a test and review keep them apart |
| C. Agents in a separate process, exchanging JSON | Even a cast cannot reach the battle | Throughput, an asynchronous loop, harder determinism; no Stage 1 agent is untrusted |

**Chosen: A** (the owner's decision, 2026-12-03). B moves the gap that
`docs/INFORMATION_BOUNDARIES.md` section 4 names without closing it. C is the right answer for
agents that are not trusted, and there are none yet.

## 5. Decisions made with the owner

1. **Scope.** Stage 1 is the arena, its record, replay, paired-match evaluation and the few scripted
   agents needed to exercise it.
2. **Formats.** Determinism and replay are tested in `gen9randombattle`, `gen7randombattle`,
   `gen9ou` and `gen9nationaldexag`. The two constructed formats use the existing fixture teams and
   stay at level 0. `gen7randombattle` is added to the registry at level 0. Paired-match numbers are
   reported for `gen9randombattle` only.
3. **Agents.** Agents receive their request, their legal actions and the new lines of their own
   stream. Two player-view agents ship (`random`, `moves-first`) and one oracle agent
   (`oracle-max-damage`, Generation 9 only).
4. **Refusals.** A refusal of an action flagged `possiblyIllegal` is ordinary play. Anything else
   that goes wrong compromises the game, which then stops (section 6.6).
5. **Records and statistics.** One record per game with full provenance; results in dated folders
   that are never overwritten and not committed; pair-level mean score with a bootstrap interval
   over pairs (sections 6.8 to 6.11).
6. **Stage 0 leftovers** are handled in a small first wave (section 8).

**Calls made while writing this document.** The owner did not rule on these one by one; they were
approved with the document.

- `sim-adapter` gains a per-side `choose`, and the arena uses it in place of `step` and snapshots
  (section 6.2, point 3).
- `LegalAction` and `mulberry32` move to `core`, with re-exports where they were (6.2).
- The oracle interface types live in `arena`, so `oracle-agents` may import `arena` (6.1, 6.4).
- `arena` does no file I/O; the baseline suite writes the results (6.1, 6.11).
- A format must be in the registry to be played (6.5).
- A stream line that changes after it was handed over compromises the game as `stream-rewritten`
  (6.3, 6.6).
- A refused action that is still listed afterwards compromises the game (6.6).
- Provenance is stored in every record, not only in the folder's manifest (6.8).
- The record keeps every submission, refused ones included, and replay re-submits all of them (6.8,
  6.9).
- `oracle-max-damage` considers plain moves only and takes the first listed switch (6.7).
- A real position for the calculator test may use any team `create` accepts (7, test 4).

## 6. Design

### 6.1 Packages and the import table

Three packages are added under `packages/`. Each gets a row in the table that
`scripts/check-boundaries.mjs` enforces, in the same change that creates it.

| Package | Holds | May import |
| --- | --- | --- |
| `agents` | The player-view agents `random` and `moves-first` | `core` |
| `arena` | The game loop, the record, replay, paired matches, pair statistics, and the oracle interface types | `core`, `formats`, `sim-adapter` |
| `oracle-agents` | The oracle agent `oracle-max-damage` | `core`, `sim-adapter`, `calc-adapter`, `arena` |

- `arena` is handed agents as arguments. It imports neither agent package.
- `oracle-agents` imports `arena` for the oracle interface types only, and `sim-adapter` for the
  types of ground truth and for dex data (`moveInfo`).
- `arena` does no file or network I/O. It returns records; the caller writes them.
- No package's `src/` imports `testkit`, as before. Tests may import any package.

### 6.2 Changes to Stage 0 packages

These are the only changes to existing packages. Each is an extension that Stage 1 needs.

1. **`core`: the `ultra` modifier.** `MoveModifier` gains `'ultra'`, written as `move N ultra`.
2. **`sim-adapter`: Ultra Burst.** `legalActions` lists a move's `ultra` variant when the request
   offers `canUltraBurst`, and no longer throws for it. `step` checks that the simulator recorded
   the modifier, as it does for the other three (the pinned simulator records an Ultra Burst in the
   action's `mega` field). Dynamax and the X and Y Mega choices still throw.
3. **`sim-adapter`: `choose(battle, side, action)`.** Submits one side's choice, as the simulator's
   own `Battle.choose` does, and runs the turn once every side that has to act has chosen. It throws
   `SimulatorError` when the side has no pending request or has already chosen, and
   `IllegalChoiceError` when the simulator refuses the choice or drops its modifier. After a refusal
   the battle is as the simulator left it: the refused side's request is updated, and the other
   side's accepted choice stands. `step` keeps its interface and behaviour.
   - Why: the simulator forbids re-submitting an accepted choice in exactly the positions where
     refusals happen (`cantUndo` under `maybeTrapped` and `maybeDisabled`), so the arena cannot ask
     one side again through `step` without restoring a snapshot and losing the updated request.
4. **`core`: agent interface types and `LegalAction`.** The player-view types of section 6.3 live in
   `core`, so that `agents` needs nothing else. `LegalAction` moves from `sim-adapter` to `core`;
   `sim-adapter` re-exports it.
5. **`core`: `mulberry32`.** The seeded generator moves from `testkit` to `core`; `testkit`
   re-exports it. There is then one generator, and agents can use it without importing `testkit`.
6. **`formats`: `gen7randombattle`.** Added to the registry with generated teams, level 0 and
   Stage 0 target 0. `docs/FORMAT_SUPPORT.md` is regenerated.
7. **`testkit` tests.** The legal-action rejection test and the clone-fidelity test are extended to
   `gen7randombattle`, and the rejection test's candidates gain the `ultra` variants. Both pass at
   full-tier sizes on Windows and Linux before the arena is built on them. A named test covers a
   real Ultra Burst (Necrozma holding Ultranecrozium Z, which the Generation 7 generator can
   produce).

The calculator adapter stays Generation 9 only. The tracker is not changed and stays untested in
Generation 7.

### 6.3 The player-view interface (in `core`)

```ts
interface AgentInfo {
  readonly id: string;                 // for example 'random'
  readonly version: string;            // changed whenever the agent's behaviour changes
  readonly settings: JsonObject;       // everything that configures the agent; may be empty
  readonly datasets: readonly string[]; // ids of datasets the policy was built from; empty in Stage 1
}

interface GameStart {
  readonly format: FormatId;
  readonly side: SideId;
  readonly seed: number;               // the agent's own seed for this game
}

interface PlayerObservation {
  readonly format: FormatId;
  readonly side: SideId;
  readonly request: string;                        // the JSON text of the side's own request
  readonly legalActions: readonly LegalAction[];   // listed with view 'player'
  readonly newLines: readonly string[];            // lines of the side's own stream not yet handed over
  readonly refused: { readonly action: Action; readonly reason: string } | null;
}

interface PlayerAgent {
  readonly kind: 'player';
  readonly info: AgentInfo;
  start(game: GameStart): (observation: PlayerObservation) => Action;
}
```

- `start` is called once per game and returns the function that decides. Whatever the agent
  remembers during a game lives in that function. Agents are synchronous.
- `request` is what `requestOf` returns and `newLines` comes from `playerLogOf`. The arena keeps
  the lines it has handed to each side, and the new lines are those after them in the side's
  stream. The simulator can later rewrite or remove an earlier `|move|` line (see the doc comment
  of `playerLogOf`). Before each observation the arena checks that the lines already handed over
  are still the start of the stream; if they are not, the game is compromised as
  `stream-rewritten` (section 6.6). This is expected to be rare (the Stage 0 tracker sample met
  none), and its count will show whether it needs a better answer.
- `refused` is `null` except when the agent is asked again after a refusal (section 6.6).
- **Plain data only.** The arena builds each observation and passes a copy made by
  `JSON.parse(JSON.stringify(...))`. The agent's answer is copied the same way before it is used. An
  agent is called with that one argument and nothing else. An agent therefore cannot hold a battle
  handle, and cannot change the arena's data by changing its observation.

### 6.4 The oracle interface (in `arena`)

```ts
interface OracleObservation {
  readonly format: FormatId;
  readonly side: SideId;
  readonly request: string;
  readonly legalActions: readonly LegalAction[];   // listed with view 'omniscient'
  readonly newLines: readonly string[];
  readonly truth: BattleTruth;                     // from truthOf
}

interface OracleAgent {
  readonly kind: 'oracle';
  readonly info: AgentInfo;
  start(game: GameStart): (observation: OracleObservation) => Action;
}
```

- An oracle agent gets ground truth as plain data, copied like a player observation. It still gets
  no battle handle.
- Its actions come from the omniscient list, which holds nothing the simulator would refuse, so any
  refusal of an oracle agent's choice compromises the game.
- A game is labelled `oracle` when either of its agents has `kind: 'oracle'`, and `player`
  otherwise. The label is computed by the arena from the agents, never passed in.

### 6.5 The game loop (`playGame` in `arena`)

`playGame` is given the format, the battle seed, both teams with their sources, the two agents, each
agent's seed and the run's provenance (section 6.8). It returns one record.

1. The format must be in the registry of `packages/formats`. The battle is created and each agent's
   `start` is called. An error here (unknown format, a team that unpacks to nothing, an agent that
   refuses the format) is a configuration error: it is thrown to the caller and no record is written.
2. At each decision point, every side that has to act is asked before any choice is submitted, so
   neither agent's answer can depend on the other's.
3. Choices are submitted with `choose`, `p1` first. When `p1`'s choice is refused in the ordinary
   way (section 6.6), `p1` is asked again and its new choice submitted, until one is accepted, and
   only then is `p2`'s choice submitted. Each submission is appended to the record's events
   (section 6.8) in the order it was made.
4. The loop ends when the simulator says the battle has ended, or when the game is compromised.
5. The arena adds no turn limit. The pinned simulator ends a battle as a tie after turn 1000.

### 6.6 Refusals and compromised games

**An agent must answer with an action from the list it was given.** Two actions are the same when
their kind, slot and modifier are equal.

**Ordinary play.** The simulator refuses an action that was listed with `possiblyIllegal: true`. The
arena then asks that side alone again. The new observation holds the simulator's own updated request
(read from the battle after the refusal), the legal actions listed from it, no new lines, and
`refused` set to the refused action and the simulator's reason. The other side is not asked again
and learns nothing. The refused submission stays in the record's events. This can repeat. The
simulator's update takes the refused action off the list (a trapped Pokémon loses its switches, a
disabled move is marked disabled), so it ends. The arena does not rely on that: if the refused
action is still on the new list, the refusal was not the ordinary kind, and the game is compromised
as `choice-refused`.

**Compromised.** Each of these marks the game compromised and stops it at once:

| Reason | When |
| --- | --- |
| `agent-unlisted-action` | The agent's answer is not an action from its list, or is not an `Action` at all. Nothing is submitted. |
| `choice-refused` | The simulator refuses, or accepts without its modifier, an action that was not flagged `possiblyIllegal`. |
| `calculator-error` | An agent throws an `AdapterError` (a damage query the calculator could not answer). |
| `agent-error` | An agent throws anything else. |
| `simulator-error` | The simulator or the adapter throws anything other than a refusal. |
| `stream-rewritten` | A line of a side's stream that was already handed to its agent has changed or gone (section 6.3). |

A compromised game has no winner. Its record holds the reason, the side concerned (if one), the
error's message and, for an `AdapterError`, its `reason`. The arena never substitutes a choice,
never skips the failing step and never goes on with the game.

### 6.7 The agents that ship

- **`random`** (`agents`). Picks uniformly among its legal actions, using `mulberry32` started from
  its game seed.
- **`moves-first`** (`agents`). Never switches voluntarily and uses a gimmick as soon as one is
  offered. It picks uniformly among the listed moves that carry a modifier (`mega`, `zmove`, `ultra`,
  `terastallize`); if there are none, among the listed plain moves; if there are no moves, among the
  listed switches.
- **`oracle-max-damage`** (`oracle-agents`). Generation 9 formats only: `start` throws for any other
  format. At a move request it asks `damageRolls` for each listed plain move that is not a status
  move, and picks the move with the highest mean damage roll (for a multi-hit move, the sum of the
  means of its hits), the lowest slot winning a tie. Accuracy is not weighed: `moveInfo` does not
  report it, and the agent does not need it. With no damaging move it picks the first listed
  move, and at a forced switch the first listed switch. It never catches an error from the
  calculator.

At team preview every agent is offered `default` only, and takes it.

The builder decides the exact tie and rounding rules of `oracle-max-damage`. The agent exists to give
the oracle interface and the calculator rule a real user, not to be strong.

### 6.8 The record

One game is one JSON object, written as one line. Schema version 1:

| Field | Content |
| --- | --- |
| `schema` | `1` |
| `label` | `'player'` or `'oracle'` (section 6.4) |
| `format` | the format id |
| `seed` | the battle seed (four numbers) |
| `teams` | for each side: the packed team, and its source (`generated` with the generator seed, or `fixture` with the fixture id) |
| `agents` | for each side: `kind`, `id`, `version`, `settings`, `datasets`, and the agent's game seed |
| `pair` | the pair's index and which of its two games this is; `null` for a game played alone |
| `events` | every submission in order: the side, the choice text, and how it ended: accepted, refused (with the simulator's reason), or failed (with the error's message) |
| `result` | `ended`, `winner` (`'p1'`, `'p2'`, `'tie'`, or `null` when compromised), `turns`; for a compromised game, as the battle stood when it stopped |
| `logHash` | SHA-256, in hexadecimal, of the omniscient log without its `\|t:\|` lines; for a compromised game, of the log as it stood when it stopped |
| `compromised` | `null`, or the reason, side, message and detail of section 6.6 |
| `provenance` | the repository commit and whether the tree was dirty, the Node version, the operating system, and the installed versions of `pokemon-showdown`, `@smogon/calc` and the `@pkmn/*` packages |

- The record holds no wall-clock value, so the same game played twice on one machine gives equal
  records.
- `provenance` is built once per run from what `buildResultManifest` in `core` already collects, and
  is given to `playGame`. It is stored in every record so that a record separated from its folder
  still says where it came from.
- A record holds both teams, so it is ground truth. Records are results; no agent is given one.
- Stage 1 builds no dataset. The rule for later stages is that a dataset builder drops every record
  whose `compromised` is not `null`, and `docs/ARCHITECTURE.md` will say so.

### 6.9 Replay

`replayGame(record)` creates the battle from the record's format, seed and teams and submits the
record's events in order with `choose`. It needs no agent. It reports a problem when an event ends
differently from the record (accepted, refused or failed; a refusal must give the same reason), or
when the final log hash, winner, `ended` or turn count differs from the record.

A compromised record replays the same way, up to where it stopped. Its last event, if the game
stopped on a submission, must be refused or fail again; a game that stopped before submitting
anything (`agent-unlisted-action`, `agent-error`, `calculator-error`, `stream-rewritten`) has no
such event. The log hash and turn count are compared at that point, and the winner is `null`.

### 6.10 Paired matches and statistics

- **A pair** is one battle seed and one pair of teams, played twice: agent A as `p1` against agent B
  as `p2`, then B as `p1` against A as `p2`, with the same teams on the same sides.
- `playMatch` is given the format, the two agents and a list of pairs (each with its seed, teams
  and team sources) and returns the records of both games of every pair. The caller chooses the
  seeds. Each agent's game seed is derived by the arena from the battle seed, the side and the game's
  place in the pair, by a rule the builder decides and records, and is stored in the record. The
  rule is salted: the first 4 bytes (big-endian) of SHA-256 over
  `${salt}:${battleSeed.join(',')}:${side}:${game}`, with a required 32-hex-character salt
  (amended by decision 0027).
- **Pair score** of agent A: the mean of its two game scores, where a win is 1, a tie 0.5 and a
  loss 0.
- **A pair is complete** when neither of its games is compromised. Incomplete pairs are left out of
  the statistic and counted.
- `pairStatistics` reports, for agent A against agent B:
  - the number of pairs played, complete and incomplete, and the number of compromised games by
    reason;
  - the mean pair score over the complete pairs;
  - a 95% interval for that mean: the percentile interval of 10,000 bootstrap resamples of the
    complete pairs, drawn with `mulberry32` from a seed that is reported with the result;
  - the number of complete pairs at each pair score (0, 0.25, 0.5, 0.75, 1).
- With no complete pair the statistic is not computed, and the result says so; it is not reported
  as 0 or 0.5.
- No per-game interval is reported anywhere.

### 6.11 The baseline suite and where results go

- A suite under `bench/suites/` (run with `npm run bench:baseline`) plays three paired matches in
  `gen9randombattle`: `moves-first` against `random`, `oracle-max-damage` against `moves-first`, and
  `oracle-max-damage` against `random`. The number of pairs is an argument with a default the
  builder chooses; seeds are fixed and written to the manifest. The agent-seed salt is drawn per run
  unless given, and is written to the manifest as `salt` (amended by decision 0027).
- Each run writes new dated folders that are never overwritten, as the throughput benchmark does:
  one under `bench/results/player/` for the player-view match and one under `bench/results/oracle/`
  for the oracle matches. A folder holds `manifest.json`, `games.jsonl` (one record per line) and
  `summary.json` (the pair statistics of each match, with the counts of compromised games).
- The writer refuses a record whose label does not match the folder it is writing to.
- Result folders are not ignored by Git, as for the throughput benchmark (decision 0010, point 11).
  No Stage 1 task commits one. An uncommitted result folder makes the next run's records say
  `dirty`, so a run meant to be kept is made from a clean tree.
- The suite exits non-zero when it could not run. Compromised games do not make it fail; they are
  reported with their count.

## 7. Tests that Stage 1 must pass

Tests follow the Stage 0 tiers (`tierSize`), and a test that takes more than about two seconds
locally gets an explicit timeout. Sample sizes are the builder's choice and are recorded.

1. **Boundary.** The boundary check has the three new rows, and its tests show that `agents`
   importing `sim-adapter`, `calc-adapter`, `arena` or `testkit` is a finding.
2. **Plain data.** An inspecting agent plays games in all four formats and fails if an observation
   differs from its own JSON copy, holds a key the interface does not name, or arrives with a second
   argument. A player observation has no `truth`. An agent that alters its observation does not
   change the game.
3. **Ordinary refusals.** Named tests with a real Arena Trap and a real Imprison: the agent picks
   the flagged action, is refused, is asked again with the updated request, and the game goes on
   uncompromised. The record holds the refused event and replays.
4. **Compromised games.** One named test per reason of section 6.6, each showing that the game
   stops, has no winner and records the reason. For `calculator-error`, `oracle-max-damage` meets a
   damage query that `damageRolls` really refuses in a real battle position, and the game is
   compromised, never scored as zero damage. A real position is one reached by `create` and
   `choose` in any registered Generation 9 format, with any team `create` accepts (it does not
   validate teams); a position made by editing a snapshot is not. Whether such a position exists
   is found out before the oracle agent is built. If none does, the builder stops and asks the
   owner.
5. **Determinism and replay.** In each of the four formats, a seeded sample of games is played
   twice and the records are equal; every record replays without a problem; and one game's log hash
   per format is pinned in the test, so that Windows and Linux are shown to agree. In the two
   random formats each game has its own generated teams. In `gen9ou` the teams are `OU_A` and
   `OU_B`, and in `gen9nationaldexag` `ND_A` and `ND_B`, with the two taking turns as `p1` from game
   to game; games differ by battle seed.
6. **Action variants.** Over the sample, the events include at least one `mega` and one `zmove` in
   `gen7randombattle` and in `gen9nationaldexag`, and at least one `terastallize` in each
   Generation 9 format. A named game covers `ultra`.
7. **Pair statistics.** Unit tests on hand-made records: a known mean; incomplete pairs left out
   and counted; the same seed gives the same interval; no complete pair gives no statistic.
8. **Oracle separation.** A game with an oracle agent on either side is labelled `oracle`; the
   writer refuses a record in the wrong folder.
9. **The suite.** At a very small size the baseline suite writes its folders, refuses to write into
   an existing one, and its summary counts a compromised game that a faulty agent caused.
10. **Stage 0 holds.** `npm run repro` passes, and the full tier passes in CI on Windows and Linux.

How the requirements are met:

| Requirement (`docs/ARCHITECTURE.md`) | Met by | Tests |
| --- | --- | --- |
| 1. The agent interface enforces the player view | 6.1, 6.3 | 1, 2 |
| 2. Oracle experiments are separate | 6.4, 6.8, 6.11 | 2, 8 |
| 3. No calculator error becomes zero, no invalid choice becomes an outcome | 6.6, 6.7 | 3, 4 |
| 4. Compromised games are excluded and counted | 6.8, 6.10, 6.11 | 7, 9 |
| 5. Determinism and replay in several formats | 6.9 | 5 |
| 6. Action variants are offered | 6.2, 6.7 | 6 |
| 7. Pair-level statistics | 6.10 | 7 |
| 8. Full provenance in every record | 6.8 | 5, 9 |

## 8. Stage 0 leftovers, done first

A small first wave, before any arena work:

- Run `npm run repro:full` as one command on Windows and in CI on Linux, and record the result in
  `docs/REPRODUCING.md`.
- Record the owner's confirmation, or correction, of the ruling that the five mechanical criteria
  are met for `gen9ou` and `gen9nationaldexag`.
- Check that the scheduled nightly workflow has started from `main`, and record it.
- The two upstream issue drafts in `docs/upstream/` stay unfiled until the owner approves filing.

The builder runs the commands and starts workflows on a pushed branch itself
(`gh workflow run ... --ref <branch>`). Pushing, and the confirmation of the ruling, wait for the
owner.

## 9. Documentation

When Stage 1 is built, these are brought up to date in the same pull requests as the code they
describe: `docs/ARCHITECTURE.md` (the new packages, the import table, and section 6 rewritten as
what exists), `docs/INFORMATION_BOUNDARIES.md` (section 4's gap and the table in section 6),
`docs/REPRODUCING.md` (the new command), `docs/FORMAT_SUPPORT.md` (generated), and one decision
record for each choice this document leaves to the builder.

## 10. Left to the builder

- The order of work and its division into waves.
- The exact text of types beyond what section 6 gives, file layout inside the packages, and names
  of internal functions.
- Sample sizes, seeds, the default number of pairs, and the percentile rule of the bootstrap.
- The rule that derives an agent's game seed.
- How the baseline suite shares the result-folder code of the throughput benchmark.

## 11. Known gaps

- The import table covers `packages/` only. An agent written inside a test or under `bench/` can
  import anything; review keeps such an agent honest.
- A cast still reaches the simulator's object from a battle handle, as in Stage 0. No agent is
  given a handle, so there is nothing for an agent to cast.
- `gen9ou` and `gen9nationaldexag` are exercised on one pair of fixture teams each. Their arena
  tests show that the arena is deterministic there, and nothing about the formats' support level.
- In `gen7randombattle` nothing is checked against the calculator or the tracker.
- The golden list of species the calculator cannot build is empty for `gen9randombattle`, so the
  baseline suite may never meet a calculator error; the named test of section 7.4 is what covers it.
