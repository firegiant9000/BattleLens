# Stage 2 specification: the ladder

Date: 2026-12-05. Status: approved by the owner on 2026-12-05 (decision 0027). Nothing in this
document is built yet. Decision 0028 records four rulings of the owner that sections 6.2, 6.5 and
6.9 are read with.

This is the specification Stage 2 is planned and built from. It starts from what Stage 1 left out
on purpose (`docs/STAGE1_SPEC.md`, section 2), from that document's known gaps (section 11), and from
decisions 0025 and 0026. Where it says "the builder decides", the choice is left to whoever
implements the task, and is recorded in `docs/decisions/` (next free number: 0027, which records
this specification).

Three words are used throughout:

- A **set** is what one Pokémon was built with: its moves, item, ability and Tera type. In
  `gen9randombattle` its level and stat spread follow from its species and set.
- A **position** is the state of a battle at a decision point, as plain data.
- A **rung** is one agent of the ladder in section 1.

## 1. Intent

Stage 2 builds the first agents that reason from what a player can see, and the three pieces of
analysis those agents are made of:

1. **See.** A tracked view of the battle, built from the agent's own stream and its own request.
2. **Believe.** For each opposing Pokémon that has appeared, the sets it could still have, with
   weights.
3. **Look ahead.** For a position, a payoff table: what one turn does for each pair of choices,
   played by the simulator over opposing teams sampled from the beliefs.

The agent is the driver (the owner's decision). Each piece earns its place by what it does to an
agent's score in the Stage 1 arena. The pieces are still built to be used without an agent: each
takes plain data and returns plain data, so a later stage's report or review can call the same
functions.

The agents form a ladder, so the arena shows what each step buys:

| Rung | Agent | What it adds to the rung below |
| --- | --- | --- |
| 0 | `moves-first` (Stage 1) | nothing: it reads only its list of legal actions |
| 1 | `max-damage` | the tracked view and the calculator, with a fixed guess for what it has not seen |
| 2 | `belief-max-damage` | damage weighed over the opposing sets that are still possible |
| 3 | `look-ahead` | the one-turn payoff table over sampled opposing teams |

- **Rungs 1 and 2 each add one thing.** Both choose as `oracle-max-damage` does (the plain damaging
  move with the highest mean damage, no gimmick, no voluntary switch; `docs/STAGE1_SPEC.md`, section
  6.7). `oracle-max-damage`, `max-damage` and `belief-max-damage` therefore differ only in what they
  know about the opposing Pokémon.
- **Rung 3 adds a bundle, not one thing.** The simulator plays the turn, so switches, status moves
  and the opponent's reply count for the first time, and a rule turns the table into a choice. Its
  score over rung 2 is the score of the bundle; this stage does not take the bundle apart.

A fifth agent, `oracle-look-ahead`, is rung 3 given the true sets of the opposing Pokémon that have
appeared, in place of its beliefs about them. It is an oracle agent and the ceiling of rung 3. It
plays the same opponents as `look-ahead`, and the difference between their scores against each
opponent is what not knowing the sets costs.

Why now. Stage 1 measured a gap and left it open: in `gen9randombattle`, `oracle-max-damage` scores
0.8500 against `moves-first` (decision 0025), and no player-view agent reads its stream at all.
Rounds 2 and 3 tried search before the boundaries held: their players were handed the whole battle,
a failed evaluation was scored as a loss or dropped, and a calculator failure became zero damage
(`docs/EXPERIMENT_LOG.md`, "Defects that recur"). Stage 2 does the same work from a player's view,
inside the arena that Stage 1 made trustworthy.

## 2. Goals, non-goals, anti-goals

**Goals**

- The tracker's view holds what the calculator, the beliefs and the look-ahead need, and every
  field it gains is checked against ground truth the way its seven existing checks are.
- A player's view of a position is one plain-data value, built only from what the agent is handed.
- Beliefs about the opposing sets come from the pinned simulator's own team generator and from what
  the stream states outright, and are scored against ground truth.
- The simulator adapter can build a battle from a described position, and how faithfully that
  battle plays the next turn is measured against real battles, with a floor.
- The look-ahead returns a payoff table for one turn. Each cell holds what the simulator's turn did
  for one pair of choices; the score of a cell is a separate, written-down function of that outcome.
- The three rungs and `oracle-look-ahead` exist. Each rung is measured in the arena against the
  rung below it, against `moves-first` and against `oracle-max-damage`, and `oracle-look-ahead`
  against the opponents of `look-ahead`, all on seeds that nothing was tuned on.
- One command shows what an agent believed and what its payoff table held at one decision of a
  recorded game.
- A failure inside any of these pieces compromises the game and is counted. None becomes a value, a
  default choice or an ordinary result. How often the rebuild and the look-ahead fail is measured
  before any agent is built on them.

**Non-goals.** Not built in Stage 2, not even as placeholders:

- Any format other than `gen9randombattle`. No format's support level is raised, and no team source
  is added: the teams question of decision 0026 is deferred again.
- Beliefs about opposing Pokémon that have not appeared. A rebuilt battle holds only the opposing
  Pokémon that have appeared, with the number the opponent has left set to what the stream shows, so
  the opponent can switch only to those.
- Taking rung 3's bundle apart with a rung between 2 and 3.
- Inference from damage amounts, from the order in which Pokémon moved, or from what the opponent
  chose to do. Beliefs use only facts the stream states: a move used, an item shown, an ability
  announced, a Tera type.
- Look-ahead beyond one turn, a search that runs to a time limit, and worker processes.
- A learned evaluator or policy, training, a dataset, a dataset writer. The model registry stays
  empty.
- A strength target. The stage ends when the ladder is built and measured (section 5, point 3).
- A report, a user interface, a review of a replay, and the spectator view.
- Running agents in a separate process.
- Team order at team preview, doubles, Dynamax, and the X and Y Mega choices, as in Stage 1.
- A server, a network client, or any connection to Pokémon Showdown's servers.

**Anti-goals.** Stage 2 has failed, even if it runs, when any of these is true:

- A player-view agent, a belief or a look-ahead reads something a player could not know: the true
  opposing team, the battle seed, exact opposing HP.
- A rebuild that fails, an evaluation that fails or a calculator error is followed by a value, a
  default choice or an ordinary-looking result.
- A number is reported on seeds that an agent was tuned on.
- A number is reported for a match in which more than 5% of the pairs are incomplete: an agent that
  fails in hard positions would be scored on the easy ones.
- The rule that turns a payoff table into a choice uses anything about which agent it is playing
  against.
- A result of `oracle-look-ahead` can be mistaken for a player-view result.
- The beliefs rule out the true set and nothing counts it.
- A rung that did not beat the rung below is left out, or is reported without the rung below.
- An agent instance that has already played games plays a game differently from a fresh instance.

## 3. Constraints

- The principles of Stage 0 and Stage 1 stand: every mechanical number comes from the simulator or
  the calculator; analysis code sees only what a player can see; nothing fails silently; no
  features, abstractions or empty packages for later.
- Stage 1's interfaces do not change: `PlayerObservation`, `PlayerAgent`, `OracleObservation`,
  `OracleAgent`, the game record (schema 1), `playGame`, `playMatch` and `pairStatistics`. The
  `agents` package keeps its row in the import table (`core` only). If the builder finds that one of
  them has to change, the builder stops and asks the owner. One thing grows without a change to
  those types: the ground truth an oracle agent is handed gains the set each Pokémon was created
  with (6.2, point 3).
- Other Stage 0 and Stage 1 packages change only where section 6 says so. Their existing tests keep
  passing; where a pinned count changes, the change and its reason are recorded in a decision.
- `experiments/` is read-only. Nothing in it is ported or imitated.
- The import rules and error rules of `docs/ARCHITECTURE.md` (sections 2 and 3) apply to new code.
- No wall-clock value appears in a record or in an assertion.
- Nothing is downloaded: no team, replay, usage statistic, dataset or model weight. What Stage 2
  knows about sets comes from the pinned simulator's generator, run locally with recorded seeds. No
  team is invented.
- **Compute.** One full reporting run of the ladder (section 5, point 5) fits in one night, about
  twelve hours, in one process on the owner's machine. Section 6 fixes the number of pairs of every
  match; the builder fits the look-ahead to the night by how many opposing teams it samples, and
  asks the owner before lowering a number of pairs. Tests follow the Stage 0 tiers, and the smoke
  tier stays fast enough to run on every push.
- The repository is public. Work is done on `stage2/*` branches, one pull request per wave, merged
  by the owner.

## 4. Approaches considered

Four questions decided the shape of the stage.

### 4.1 How the look-ahead gets a battle to play forward

A player-view agent holds no battle. To play a turn forward it needs one of its own.

| Approach | What it gives | What it costs |
| --- | --- | --- |
| A. A table from the calculator alone: damage rolls and speed order for each pair of choices, no simulator | Fast; nothing to rebuild | Turn order, switches and side effects would be rules written by hand, which is a second battle engine; a status move has no value |
| **B. Rebuild the position**: a new adapter function creates a battle from the agent's own team, a sampled opposing team and the tracked state, and the simulator plays the turn | The simulator resolves every turn, for every move | A forced state can miss what a player cannot see (the length of a sleep, the HP of a Substitute) and what the rebuild forgets to set |
| C. Replay the stream: a second battle replays the whole game with a sampled opposing team, drawing its random numbers again until the events match | Reaches only states the simulator itself produced, and rejects a team that cannot match | Round 2 followed 54 of 60 games this way even with the true teams (experiment B6); a wrong guess at the team leaves the agent without a look-ahead in the middle of a game; the cost grows with the length of the game |

**Chosen: B** (the owner's decision, 2026-12-05), after a throwaway spike. A breaks the first
principle of Stage 0. C is fragile exactly where the beliefs are uncertain. B's weakness can be
measured, and section 7 sets a floor on it.

**The spike.** It is not in the repository and its numbers are a reason for this choice, not a
result of Stage 2. In `gen9randombattle` it played 60 seeded random games, sampled 1,041 decision
points where both sides had an ordinary move request, and at each one built a new battle from the
two true teams and a state forced field by field (nothing was copied through a snapshot). With the
real battle's random-number state copied in, it submitted the same pair of choices to both and
compared the turn.

- With exact opposing HP, the turn's log was identical in 97.3% of the positions.
- With opposing HP taken from the percentage a player sees, the turn as that player sees it was
  identical in 91.5%: 97.0% up to turn 5, 94.0% up to turn 15 and 88.4% after. Most of the
  difference was a percentage one point off.
- No rebuild threw, and no choice was refused in the rebuilt battle that the real one accepted.
  That is none in 1,041, which bounds the failure rate at about 0.3% and no lower. A look-ahead
  makes thousands of evaluations in one game, so this does not show that failures are rare enough
  (section 5).
- The misses with exact HP had named causes: things a player cannot count (total sleep turns, the
  length of a rampage, Substitute HP) and things the spike did not set (Wish, Throat Chop, the state
  of some abilities, two formes).
- Building a battle took 0.6 to 0.7 ms and playing one turn on it 0.6 to 0.7 ms, on the owner's
  machine.

What the spike did not cover: an opposing team that is guessed and not true, a state read from the
tracker and not from the battle, and any agent's play (the games were random).

### 4.2 Where the weights of the possible sets come from

| Approach | What it gives | What it costs |
| --- | --- | --- |
| **Sample the generator**: generate a large seeded set of teams and count, per species, how often each set appears | The weights are the simulator's own, with no rule copied | A build step; a rare set the sample never produced has no weight, which is counted |
| Read the generator's data file (`sets.json`) and work the weights out | No sampling | The file holds each species' level and, per role, its move pool, abilities and Tera types; which moves go together and which item is given are in the generator's code, so the weights would be a copy of that code written by hand |

**Chosen: sampling** (a call made while writing; section 5). A second throwaway check, also outside
the repository, generated 60,000 seeded teams at 0.6 ms each. There were about 6,000 distinct sets
in all, a median of 6 per species and at most 165. A table built from 50,000 of the teams held
99.94% of the sets of 10,000 teams kept apart, and 99.61% of those teams had all six of their sets
in it. So the table is small, quick to build, and misses little.

### 4.3 How an agent gets its tracked view

| Approach | What it gives | What it costs |
| --- | --- | --- |
| **The agent feeds its own tracker** from the `newLines` it is already handed | `PlayerObservation` and the arena do not change; the tracker cannot see more than the agent was given | A package of player-view agents may import `tracker` |
| The arena builds the tracked view and hands it over in the observation | Agents stay free of the tracker | The Stage 1 interface changes, and the arena, which holds the battle, would build what the agent reasons from |

**Chosen: the agent feeds its own tracker** (a call made while writing; section 5). The `agents`
package of Stage 1 is left as it is, and the new agents go in a new package (section 6).

### 4.4 Where the code that reaches the simulator lives

The look-ahead has to create battles, so some player-view code must be able to reach
`sim-adapter`. That package also exports `truthOf`, `logOf`, `snapshot` and `generateTeam`, and an
agent holds a game seed that the arena derives from the battle seed (`agentSeed` in
`packages/arena/src/match.ts`). Today the import table keeps every player-view agent away from all
of that, and a program checks it.

| Approach | What it gives | What it costs |
| --- | --- | --- |
| A. The package of the new agents imports `sim-adapter` | Fewest packages | Player-view agents sit beside `truthOf` and `generateTeam`, and only review keeps them apart. Stage 1 rejected this shape for the same reason (`docs/STAGE1_SPEC.md`, section 4, approach B) |
| **B. One narrow package in between**: it alone imports `sim-adapter`, and it exports only functions that take a described position as plain data and return plain data | The boundary check keeps its job: the agents' package cannot name `truthOf` or `generateTeam`, and the narrow package's exports are a short list that a test pins | One more package, and that package is trusted: review keeps it to rebuilding and playing a turn |
| C. Agents in a separate process | Even a cast reaches nothing | As in Stage 1: throughput, an asynchronous loop, harder determinism; no agent is untrusted |

**Chosen: B** (a call made while writing; section 5). The same reasoning puts the sampling of the
generator outside the packages an agent can import: a script builds the table of sets and weights,
and the beliefs read the table and never call the generator.

## 5. Decisions made with the owner

Made on 2026-12-05.

1. **Scope.** Stage 2 is three parts in this order: the tracked view for agents, beliefs about the
   opposing sets, and a look-ahead. Each part ends in its own measurement, so the stage can stop
   after any part and still say honestly what it showed.
2. **The agent is the focus.** The stage wants both the agent and the analysis, with the agent in
   front: it drives and shapes the rest. The analysis pieces are built so that they can be used
   without an agent.
3. **The finish line.** Stage 2 is done when every rung exists, passes its tests and has its
   numbers reported, whatever they are. One agent **beats** another when the whole 95% interval of
   its mean pair score is above 0.5; every comparison is reported with its interval, whichever way
   it falls. A rung that does not beat the rung below is recorded as a finding. There is one hard
   floor: `look-ahead` beats `moves-first` on the reporting seeds, in a match with at most 5% of its
   pairs incomplete. If it does not, the builder stops and asks the owner. There is no strength
   target. A gauge of how far along the agents are is reported and is not a gate: each rung's score
   against `oracle-max-damage`, and the scores of `oracle-look-ahead` beside those of `look-ahead`
   against the same opponents.
4. **The look-ahead rebuilds the position** (approach B of section 4.1), chosen after the spike.
5. **Compute.** A full reporting run may take one night in one process. No worker processes.
   Development uses a small number of pairs for a quick look.
6. **A way to look inside a decision ships.** One command takes a recorded game and a turn, runs
   the agent again on that side's stream, and writes what it believed and its payoff table as JSON.

**Calls made while writing this document.** The owner did not rule on these one by one; they are
approved with the document.

- The format is `gen9randombattle` only, and the teams question of decision 0026 stays deferred.
- Beliefs cover the sets of opposing Pokémon that have appeared, and use only what the stream
  states outright (section 2, non-goals).
- The weights come from sampling the generator (4.2).
- The agent feeds its own tracker, and no Stage 1 interface changes (4.3, section 3).
- Only one narrow package may reach the simulator on a player-view agent's behalf, and a script
  outside the agents' reach builds the table of sets (4.4).
- Rungs 1 and 2 choose by `oracle-max-damage`'s rule, and rung 3 is a bundle that this stage does
  not take apart (section 1).
- Opposing Pokémon that have not appeared are absent from a rebuilt battle, and `oracle-look-ahead`
  is given true sets only for those that have appeared (sections 1 and 2).
- `oracle-look-ahead` is compared with `look-ahead` through the same opponents, not head to head: a
  score between the two is not a distance.
- Tuning and reporting use separate seed ranges, and every reporting run is recorded.
- Learning and datasets stay out of Stage 2.
- **Failures stay strict.** Any failure inside the look-ahead, the beliefs, the tracker or the
  calculator compromises the game, as an agent's throw already does in Stage 1; nothing is drawn
  again or skipped. Two things keep that honest:
  - The failure rate of the rebuild and the look-ahead is measured before any agent is built on
    them, from tracked state and sampled sets, over enough evaluations to show whether more than 5%
    of games would be compromised (section 7 gives the size). If they would, the builder stops and
    asks the owner.
  - A match with more than 5% of its pairs incomplete has no reported number (section 2,
    anti-goals).
- The rule that turns a payoff table into a choice, and the function that scores a cell, are left
  to the builder, chosen on the tuning seeds and recorded (section 10). The rule may not use
  anything about which agent it is playing against.
- The number of pairs is fixed per match in section 6, with more pairs for the matches that need no
  look-ahead.
- At a forced switch every rung takes the first listed Pokémon, and the look-ahead does not model
  the opponent's Terastallization (6.8, 6.9).
- A belief that no sampled set fits falls back to the species' weights and says so; it is a state
  of the belief, not a failure (6.6).
- The record's schema stays as it is, so a failed rebuild is recorded under the Stage 1 reason
  `calculator-error` with a detail that names it (6.10).

## 6. Design

### 6.1 Packages and the import table

Four packages are added under `packages/`, and one Stage 1 row grows. Each new package gets its row
in the table that `scripts/check-boundaries.mjs` enforces, in the same change that creates it.

| Package | Holds | May import |
| --- | --- | --- |
| `player-view` (new) | The player's view of a position, built from what an agent is handed (6.4) | `core`, `tracker` |
| `beliefs` (new) | The possible sets of each opposing Pokémon, with weights; it reads the set table (6.5, 6.6) | `core`, `player-view` |
| `payoff` (new) | The payoff table, the score of a cell and the rule that reads a table (6.8). The one package that reaches the simulator for a player-view agent | `core`, `player-view`, `sim-adapter` |
| `reasoning-agents` (new) | The agents `max-damage`, `belief-max-damage` and `look-ahead` (6.9) | `core`, `calc-adapter`, `player-view`, `beliefs`, `payoff` |
| `oracle-agents` (grows) | Also the agent `oracle-look-ahead` | as before, and `player-view`, `payoff` |

- `agents`, `arena`, `formats` and `testkit` keep their rows. If the builder needs `testkit` to
  import a new package for a driver, that row grows in the same change and a decision records it.
- `reasoning-agents` may not import `sim-adapter`, `arena`, `testkit`, `tracker`, `formats`,
  `agents` or `oracle-agents`. It reaches the tracker through `player-view` and the simulator
  through `payoff`, and through nothing else.
- `player-view` and `beliefs` import no adapter of the simulator or the calculator.
- **`payoff` is narrow.** Its index exports a short list that a test pins (section 7, test 1).
  No export takes or returns a battle handle, a snapshot, a seed of the real battle or a generated
  team. What it takes is a player's view, sets for the opposing Pokémon, options and a seed for its
  own random numbers; what it returns is plain data.
- No package's `src/` imports `testkit`, as before. Tests may import any package.
- The suites and the commands of 6.12 and 6.13, and the program that builds the set table, are
  under `bench/` or `scripts/`, which the package table does not cover. They may use ground truth,
  as Stage 1's baseline suite does.

### 6.2 Changes to existing packages

These are the only changes to Stage 0 and Stage 1 packages.

1. **`tracker`: a fuller view.** `TrackedBattle` gains the fields of 6.3. `createTracker`, `feed` and
   `viewOf` keep their signatures, and the tracker still has no side parameter and imports `core`
   only.
2. **`testkit`: the tracker's checks.** `trackerMismatches` gains one check per field of 6.3, beside
   the seven it has. `runTrackerGame` and the tracker acceptance test use them.
3. **`sim-adapter`: `rebuild`, and the created set in ground truth.** `rebuild` creates a battle
   from a described position (6.7), with the types of that description, and throws `SimulatorError`
   when it cannot build one. `truthOf` also reports, for each Pokémon, the set it was created with:
   its moves, item, ability, Tera type, level, EVs, IVs and nature. Today it reports only the
   current item and moves and no Tera type before Terastallization, so nothing says what a
   Pokémon's set was. The field is added, and nothing is removed or renamed. This is the **true
   set** that `oracle-look-ahead`, the belief measurement and tests 3, 6, 7 and 13 use.
4. **`calc-adapter`: a Pokémon described by its stats.** A request gives the agent's own Pokémon by
   their stats, not by EVs and IVs, and `CalcPokemon` uses given stats only for a transformed
   Pokémon today. The adapter gains a way to describe any Pokémon by its level, its max HP and its
   five other stats. The differential test covers it: the same positions, described by stats, give
   the same rolls as when described by EVs and IVs.
5. **`core`: two reasons.** `AdapterErrorReason` gains one reason for a position that could not be
   rebuilt or played and one for a species the set table does not hold (6.10). The builder names
   them.
6. **`oracle-agents`: `oracle-look-ahead`** (6.9), and its row in the table (6.1).

The arena, the `agents` package, the formats registry and the record are not changed.

### 6.3 The tracked view

Today the tracked view holds, per side, the active Pokémon only (species, HP, status, stat stages,
moves shown) and the ids of the side conditions, and for the battle the turn and the weather. The
calculator, the beliefs and the rebuild need more. The view gains:

| Where | Field |
| --- | --- |
| Each side | Every Pokémon of that side the stream has shown, active or not, and which one is active |
| Each side | How many Pokémon the side has, and how many have fainted |
| Each Pokémon | Its level; whether it has fainted |
| Each Pokémon | Its item as far as the stream has shown it: not shown yet, shown and held, or shown and gone |
| Each Pokémon | Its ability, once the stream has shown it |
| Each Pokémon | Its Tera type, once it has Terastallized |
| Each Pokémon | How many times the stream has shown each of its moves used |
| Each Pokémon | The turn it last came in, and for sleep and bad poison the turn the status began |
| The active Pokémon | The effects on it that the stream shows (confusion, Substitute, Leech Seed, Taunt, Encore and the like), each with the turn it began and the move it is tied to where there is one |
| Each side | For each side condition, its layers and the turn it began |
| The battle | The terrain, and effects on the whole field such as Trick Room, each with the turn it began; the turn the weather began |

- The view still holds nothing the stream did not carry. A length the stream does not state (how
  long a sleep will last, how much HP a Substitute has) is not in it.
- Each field has a check against ground truth in `trackerMismatches`, and the acceptance test
  asserts that each check was exercised at least once over its sample, as it does for the seven
  today. For a field the stream reveals only in part (item, ability, moves), the check is that what
  the view says is true, not that the view is complete.
- The new checks run in every format where the tracker acceptance test runs today. If one fails in
  a format, that format's `tracker` criterion in the registry is no longer met; the builder records
  it and tells the owner. Stage 2 needs them to pass in `gen9randombattle`.
- **Found out first.** Whether the pinned protocol client exposes each field is checked before
  anything is built on the view. A field it does not expose is read from the protocol lines by the
  tracker itself, under the same check. If a field in this table cannot be had at all, the builder
  stops and asks the owner.
- Moves used under an Illusion that was not exposed are listed for the Pokémon that was imitated,
  as today. 6.6 says what the beliefs do about it.

### 6.4 The player's view (`player-view`)

`player-view` turns what an agent is handed into one plain-data value, the `PlayerView`:

- the format, the side and the turn;
- the agent's own team as its request gives it: for each Pokémon its species, level, exact HP and
  max HP, status, its five other stats, moves with their PP, item, ability, Tera type and whether
  it is active;
- the request's own flags for the active Pokémon (which moves are usable, whether it may be
  trapped, whether it can Terastallize);
- the tracked view of 6.3, from the lines of the agent's own stream.

It is built by a function that is given a `GameStart` once and then each `PlayerObservation` in
order, and returns the view after each one. Those are its only inputs. It keeps a tracker of its
own and feeds it the observation's `newLines` and nothing else.

- The view is plain data: equal to its own JSON copy.
- A view holds nothing about the opposing side that the stream has not shown.
- When the tracker throws, the error passes through unchanged (6.10).

### 6.5 The set table

The set table says, for each species of `gen9randombattle`, which sets the generator gives it and
how often.

- A program outside `packages/` builds it: it generates `N` teams with `generateTeam` from recorded
  seeds (6.11) and counts, for each species, each distinct set. A set here is the moves, the item,
  the ability, the Tera type, the level, and the EVs, IVs and nature the generator gave.
- The table records `N`, the seed range, the simulator's version and a hash of its own content. That
  id is what an agent names in `AgentInfo.datasets`, so every record says which table its agent
  used.
- `N` is at least 200,000 teams for the table the suites use. The builder chooses the exact `N` and
  whether the table is committed or built on first use and kept out of Git; either way it is
  rebuilt exactly from its seeds, and the choice and the file's size are recorded.
- **The table is handed over, not loaded.** No package reads the table from a file. `beliefs` takes
  it as an argument, and the three agents that use it are made by a function that is given the
  table. The suites, the commands and the tests load or build it and pass it in. A test may use a
  smaller table built from fewer seeds; a table's hash says which one it is.
- The weights are per species. They ignore what the generator does across a team (it avoids some
  combinations of teammates). Section 11 lists this.
- A set the sample never produced has no weight. Test 6 counts how often the true set is such a
  set.
- Nothing is downloaded and no set is written by hand.

### 6.6 Beliefs (`beliefs`)

`beliefs` is a function from a `PlayerView` and the set table to, for each opposing Pokémon in the
view, a list of sets with weights that sum to 1.

- **Start.** The sets of the Pokémon's species in the table, weighted by their counts.
- **Evidence.** Only what the view states: moves shown as that Pokémon's own, an item shown, an
  ability shown, a Tera type shown. A set that lacks a shown move, or differs from a shown item,
  ability or Tera type, is removed, and the rest are weighted again. Evidence is about the set the
  Pokémon started with: an item or ability that the stream shows was changed during the battle
  (Trick, Knock Off, Skill Swap and the like) is evidence only as far as the stream shows what it
  was before. The builder lists the cases it handles and the ones it leaves as "not evidence".
- **No set fits.** When the evidence removes every set, the belief for that Pokémon is the start
  again, marked as not fitting. This happens for a true set the sample never produced and for moves
  listed under an Illusion. It is a state of the belief, visible to its caller and to the inspect
  command, and test 6 counts it. It is not an error.
- **Unknown species.** A species the table does not hold at all is an error: the function throws an
  `AdapterError` (6.10).
- **Sampling.** A second function draws, from the beliefs and a seeded generator, one set for each
  opposing Pokémon in the view. The draws for different Pokémon are independent.

Beliefs do not cover opposing Pokémon that have not appeared, and use nothing but the evidence
above (section 2).

### 6.7 Rebuilding a position (`rebuild` in `sim-adapter`)

`rebuild(description)` returns a new battle at a described position. The description is plain data:

- the format, the turn and a seed for the new battle's random numbers;
- for the side that is looking ahead: its team as its `PlayerView` gives it (stats, not EVs);
- for the other side: a set for each of its Pokémon that has appeared, its HP as a fraction, and
  how many Pokémon that side has left in all;
- for both sides, the state the tracked view holds (6.3): who is active, status, stat stages, the
  effects on the active Pokémon, items gone, moves used, Tera, side conditions, weather, terrain
  and field effects, each with the turn it began where the view has one.

Rules:

- The battle is created from the teams and then its state is set field by field. Nothing is copied
  from another battle, and `rebuild` is given no snapshot.
- The side that is looking ahead has, in the rebuilt battle, the stats its request showed. Test 7
  checks this through the rebuilt battle's own request.
- Opposing HP is set from the fraction. The builder decides the rounding and records it.
- **What a player cannot count** (how long a sleep lasts in all, how long a confusion or a rampage
  lasts, the HP of a Substitute) is left to the simulator's own draw from the new battle's random
  numbers, or to a default the builder records. Each such value is listed in the decision that
  records `rebuild`.
- **Opposing Pokémon that have not appeared are absent.** The number the opposing side has left is
  set to what the description says, so the battle does not end when the last one that has appeared
  faints, and the opponent can switch only to those that have appeared.
- The description covers a decision point where both sides have an ordinary move request. `rebuild`
  throws for any other.
- A description `rebuild` cannot build, and a state it does not know how to set, make it throw. It
  never returns a battle with part of the description left out.

The rebuilt battle is an ordinary `SimBattle`. Only `payoff` and tests call `rebuild`.

### 6.8 The payoff table (`payoff`)

`payoffTable(view, samples, options, seed)` plays one turn forward and returns a table. `samples`
is a list of `K` assignments of a set to each opposing Pokémon in the view: drawn from the beliefs
for `look-ahead`, and `K` copies of the true sets for `oracle-look-ahead`.

- **Rows** are the agent's own legal actions, as its observation lists them, Terastallization
  included.
- **Columns**, for each sample, are the opposing active Pokémon's moves in that sample's set,
  without a gimmick, and a switch to each other opposing Pokémon that has appeared and has not
  fainted. The opponent's Terastallization is not modelled (section 11).
- **A cell**, for one row, one column and one sample, is the outcome of one turn: the position is
  rebuilt (6.7) with that sample's sets, both choices are submitted, and the turn runs. The outcome
  is plain data read from the look-ahead's own battle after the turn: at least the HP, status and
  fainted flag of every Pokémon in it, whether the battle ended, and who won. The builder decides
  what else.
- The random numbers of every rebuilt battle come from the `seed` argument. The same view, samples,
  options and seed give the same table.
- A row the simulator refuses in a rebuilt battle (a switch out of a trap the opposing set turns
  out to have, a disabled move) is recorded in that cell as refused. It is an outcome, not an error.
  A column is never refused: columns are read from the rebuilt battle's own legal actions.
- Anything else that goes wrong (the rebuild throws, the simulator throws) makes `payoffTable`
  throw an `AdapterError` (6.10). No cell is left empty and none is filled with a value.
- The table is plain data, and holds no battle.

Two more functions live here, both pure:

- **The score of a cell**: a number from an outcome. Written down, with no learned part.
- **The rule**: from a table, the scores and a seed, the row to play. It is given nothing else, so
  it cannot know which agent it is playing against. A row whose score is lower than another row's
  in every column of every sample is never chosen.

The builder chooses the score and the rule on the tuning seeds and records both, with every
candidate that was tried and its numbers (section 10). `K` is the builder's too, within 6.12.

### 6.9 The agents

All four are built the same way: `start` makes a `player-view` builder for the game, and the
function it returns feeds each observation in and decides from the view. Each also has an
**explained** form, which returns the action together with what it was decided from; the agent
proper returns only the action. The inspect command (6.13) uses the explained form.

- **`max-damage`** (`reasoning-agents`). `oracle-max-damage`'s rule (`docs/STAGE1_SPEC.md`, section
  6.7) from a player's view. The attacker is its own active Pokémon, described by the stats of its
  request. The defender is the opposing active Pokémon with its tracked species, level, HP
  fraction, status, stat stages and Tera type, and a **fixed guess** for the rest: a rule the builder
  records, that uses nothing from the set table. With no damaging move it takes the first listed
  move.
- **`belief-max-damage`** (`reasoning-agents`). The same, with the defender's unseen part taken
  from the beliefs: the mean damage of a move is its mean over the sets still possible, by weight.
- **`look-ahead`** (`reasoning-agents`). At an ordinary move request with more than one legal
  action it draws `K` samples from its beliefs, builds the payoff table and plays the row the rule
  picks.
- **`oracle-look-ahead`** (`oracle-agents`). The same as `look-ahead` in every step but one: its
  samples are `K` copies of the true sets of the opposing Pokémon that have appeared, read from
  the created sets in `truth` (6.2, point 3). It builds its view from its stream and request as `look-ahead` does, and uses `truth` for
  nothing else. Both call the same `payoffTable`, score and rule, with the same `K`.

For all four:

- At any request that is not an ordinary move request (a forced switch, a switch in the middle of
  a turn), the agent takes the first listed action. With one legal action it takes it. At team
  preview it takes `default`. Choosing who comes in is not built in Stage 2 (section 11).
- Random numbers come from the agent's game seed, through `mulberry32`.
- `AgentInfo.settings` holds everything that configures the agent (`K`, the names of the score and
  the rule, the fixed guess), and `AgentInfo.datasets` names the set table for the three agents that
  read it.
- Whatever the agent remembers during a game lives in the function `start` returns. An instance
  that has played other games plays a game exactly as a fresh one does (test 13).
- `oracle-look-ahead`'s games are labelled `oracle` by the arena, as for any oracle agent.

### 6.10 Failures

- A failure in the tracker, the beliefs, the calculator, the rebuild or the look-ahead is thrown,
  reaches the arena as the agent's throw, and compromises the game. No agent catches one, and
  nothing is drawn again, skipped or replaced.
- **How it is recorded.** The record's schema does not change. The arena records an `AdapterError`
  from an agent under the reason `calculator-error`, with the error's own reason as the detail, and
  anything else as `agent-error`. So the tracker, the set table and the look-ahead throw
  `AdapterError`s, each with its own reason (the tracker's is the existing `protocol-exception`;
  the other two are the new ones of 6.2, point 5), and `payoff` wraps a
  `SimulatorError` from `rebuild` or from the turn in one. In Stage 2 `calculator-error` therefore
  means "an adapter the agent called could not answer", and the detail says which. Every summary and
  printed line of 6.12 breaks compromised games down by reason and by detail.
- A refused row in a payoff table and a belief that no set fits are not failures (6.6, 6.8).
- A match with more than 5% of its pairs incomplete has no reported number (6.12). A pair is
  incomplete as in Stage 1: when either of its games is compromised, whichever side or part caused
  it.
- A failure that a test or a measurement finds is a defect to fix in the code that failed. What is
  not allowed is to catch it, skip the position or leave part of a state out so that it stops
  showing.

### 6.11 Seeds

Seeds are `seed4(base + i)`, as in the baseline suite. The ranges do not overlap:

| Use | Battle seed | Team seeds |
| --- | --- | --- |
| The baseline suite (Stage 1) | `1_000_000 + k` | `2_000_000 + 2k`, `+ 1` |
| Tuning | `3_000_000 + k` | `4_000_000 + 2k`, `+ 1` |
| Reporting | `5_000_000 + k` | `6_000_000 + 2k`, `+ 1` |
| The measurements of 6.12 (beliefs, failure rate) | `7_000_000 + k` | `8_000_000 + 2k`, `+ 1` |
| The set table's sample | none | `10_000_000 + i` |

- Tests choose their own seeds, outside the reporting range.
- **The reporting seeds are for reporting.** No score, rule, guess, `K` or other choice is made by
  looking at a result on them. A program cannot check this; it is held by review, and by this
  record: every run on the reporting seeds is numbered and written into a decision with its
  commit, its numbers and what changed since the run before. If an agent changes after a reporting
  run, the earlier run stays in the record and the final numbers are those of the last run. After
  a third reporting run the builder asks the owner before making another.

### 6.12 The suites and where results go

Three commands under `bench/`, each writing new dated folders that are never overwritten, as the
baseline suite does, with oracle games in an `oracle/` folder and player games in a `player/`
folder.

**The belief measurement** (`npm run bench:beliefs`). It plays seeded games between two
`max-damage` agents and, at every decision point, compares one side's beliefs with the true sets of
the opposing Pokémon that have appeared. It reports, overall and by turn: how often the true set
has a weight above zero; the mean weight on the true set, beside the same number for the start of
6.6 with no evidence; the mean number of sets still possible; and how often a belief was marked as
not fitting, by cause where the cause can be named (a set the sample never produced, an Illusion,
another). The builder chooses the number of games and records it.

**The failure measurement** (`npm run bench:look-ahead-failures`). Before any look-ahead agent is
built, it plays seeded games between two `belief-max-damage` agents and, at each ordinary move
request of one side, builds that side's view from its stream, draws `K` samples from its beliefs
and calls `payoffTable`, with the `K` the ladder will use. It counts the decisions at which
`payoffTable` threw, by reason and message. The count is per decision, so it already covers every
cell of every sample of a table. Over at least 6,000 decisions from at least 200 games, it may
throw at no more than 5. That is the rate at which about 5% of pairs would be incomplete when one
agent looks ahead about 30 times in each of a pair's two games. If it throws at more after the
defects it shows are fixed (6.10), the builder stops and asks the owner. The 5% rule on the
ladder's own matches (below) is the final check. The measurement also reports the time one decision
takes, which is what `K` is set from (below).

**The ladder** (`npm run bench:ladder -- --seeds tuning|reporting`, tuning by default). It plays
these matches in `gen9randombattle`. The first agent of each is the one scored.

| Match | Pairs |
| --- | --- |
| `max-damage` against `moves-first` | 1,000 |
| `max-damage` against `oracle-max-damage` | 1,000 |
| `belief-max-damage` against `max-damage` | 1,000 |
| `belief-max-damage` against `moves-first` | 1,000 |
| `belief-max-damage` against `oracle-max-damage` | 1,000 |
| `look-ahead` against `belief-max-damage` | 200 |
| `look-ahead` against `moves-first` | 200 |
| `look-ahead` against `oracle-max-damage` | 200 |
| `oracle-look-ahead` against `belief-max-damage` | 200 |
| `oracle-look-ahead` against `moves-first` | 200 |
| `oracle-look-ahead` against `oracle-max-damage` | 200 |

- Those are the numbers of a reporting run. `--pairs` sets a smaller number for a quick look, and a
  quick look is never a reported result. `--matches` plays a subset, so that part 1 and part 2 can
  be measured before part 3 exists.
- Every match with the same number of pairs plays the same pairs, pair `k` having the seeds of
  6.11.
- **`K` and the night.** The six look-ahead matches are 2,400 games. At the spike's timings a night
  leaves each look-ahead decision roughly 450 evaluations, which the builder measures again on the
  built code. The builder sets `K` so that a full reporting run fits the night, and records the
  measured time. `K` is at least 4. If the night does not fit `K = 4`, the builder stops and asks
  the owner; the numbers of pairs are not lowered without asking.
- **What is written.** As for the baseline: `manifest.json`, `games.jsonl` and `summary.json` in each
  label's folder. The summary holds the `pairStatistics` of each match, the compromised games by
  reason and by detail, and for each match whether it is **reportable**: at most 5% of its pairs
  incomplete. For a match that is not reportable the summary and the printed line give the counts
  and no mean and no interval.
- **The comparisons.** The summary also lists, from the reportable matches: for each rung, whether
  it beats the rung below (section 5, point 3); the hard floor; and the gauge, each rung's score
  against `oracle-max-damage` and the scores of `look-ahead` and `oracle-look-ahead` side by side
  against each of their three opponents.
- The suite exits non-zero when it could not run. Compromised games, a match that is not
  reportable and a hard floor that is not met do not make it fail; they are printed.
- Result folders are not ignored by Git and no task commits one, as in Stage 1.

### 6.13 Looking inside a decision

`npm run inspect -- --games <games.jsonl> --game <n> --side <p1|p2> --decision <d>` writes one JSON
document: what the agent on that side was handed at its `d`-th decision of that game, and what it
decided from.

- It plays the recorded game again in the arena, from the record's format, seed, teams and agent
  seeds. The inspected side is played by the agent the record names, in its explained form, made
  from the record's own `settings` and from the set table its `datasets` names, never from today's
  defaults. The other side is played by an agent that only repeats that side's recorded choices in
  order.
- The agent is handed observations by the arena as in any game, and nothing else: it sees no
  record.
- **The check.** The new game's events, result and log hash must equal the record's. If they do
  not, or if the record names an agent, a version or a set table the command does not have, the
  command exits non-zero and writes nothing. A record whose agent does not decide the same way twice is thereby
  caught.
- The document holds the observation, the `PlayerView`, and what the explained form returned: for
  `max-damage` and `belief-max-damage` the damage of each move and, for the second, the beliefs it
  was weighed over; for the two look-ahead agents the beliefs or the true sets, the samples, the
  payoff table with its outcomes and scores, and the row chosen. It says whether the agent is an
  oracle agent.
- It works for the four agents of 6.9. For a decision where the agent took the first listed action
  (6.9), the document says so.
- The command is under `bench/` or `scripts/`. It reads a record, which is ground truth, and hands
  the agent none of it.

## 7. Tests that Stage 2 must pass

Tests follow the Stage 0 tiers (`tierSize`), and a test that takes more than about two seconds
locally gets an explicit timeout. Sample sizes are the builder's choice and are recorded, except
where a number is given here. A floor given here is checked at full-tier sizes. Where a test says
"the builder stops and asks the owner", the stage does not go on past that point without an answer.

1. **Boundary.** The boundary check has the four new rows and the grown `oracle-agents` row. Its
   tests show that these are findings: `reasoning-agents` importing `sim-adapter`, `arena`,
   `testkit`, `tracker` or `oracle-agents`; `player-view` or `beliefs` importing `sim-adapter` or
   `calc-adapter`; `payoff` importing `calc-adapter`, `arena` or `testkit`. A test pins the names
   exported by the `payoff` index, and fails when one is added.
2. **The tracked view.** Each field of 6.3 has a check in `trackerMismatches`. The tracker
   acceptance test passes with them in `gen9randombattle`, and each new check is exercised at least
   once over the sample. The result in the other formats where that test runs is recorded (6.3).
3. **The player's view.** Over seeded games in `gen9randombattle`, built from one side's
   observations only: every view equals its own JSON copy; the own team in it agrees with ground
   truth (HP, stats, moves, PP, item, ability, Tera type); and every move, item, ability and Tera
   type it holds for an opposing Pokémon is in a line of that side's stream. The function that
   builds it takes a `GameStart` and observations and nothing else.
4. **The set table.** Built twice from the same seeds it is identical, and its recorded hash
   matches its content. A slice of the sample, generated again in the test, gives the counts the
   table holds for it. Every species `fieldableSpecies` lists for the format is in the table, or the
   test names the ones that are not and the builder asks the owner.
5. **Beliefs, by hand.** On a small hand-made table: a shown move, item, ability or Tera type
   removes exactly the sets without it; the weights that remain keep their proportions and sum to
   1; evidence that removes every set gives the start again, marked as not fitting; a species the
   table lacks throws; sampling with the same seed gives the same sets.
6. **Beliefs, against truth.** Over the sample of the belief measurement at a small size: wherever
   the true set has no weight, or the belief is marked as not fitting, the case has a named cause,
   and a case without one fails the test. The measurement at its full size is run once and its
   numbers recorded in a decision (6.12). One floor is set: with the suites' table, the true set of
   an opposing Pokémon is in the table in at least 99% of the cases. Under that, the builder stops
   and asks the owner.
7. **Rebuild fidelity.** Over seeded games in `gen9randombattle`, at decision points where both
   sides have an ordinary move request, a battle is rebuilt and given the real battle's
   random-number state (read from its snapshot text, in the test only). The same pair of choices is
   submitted to both, and the turn is compared.
   - **From ground truth.** The description is read from the real battle, with both true teams and
     exact HP. The turn's log is identical in at least 95% of the positions.
   - **From a player's view.** The description is one side's `PlayerView` with the true sets of the
     opposing Pokémon that have appeared. Positions where a choice involves an opposing Pokémon that
     has not appeared are left out and counted. The turn as that side's stream shows it is identical
     in at least 85% of the positions compared.
   - In both, no rebuild throws, the looking side's request in the rebuilt battle shows the stats
     of its real request, and every difference is grouped by its first differing line. The groups
     and their counts are recorded in a decision.
   - If a floor is missed, the builder stops and asks the owner. The stage can end after part 2
     (section 5, point 1).
8. **Rebuild refuses what it cannot build.** Named tests: a description with a species the format
   does not have, one at a forced switch, and one with a state `rebuild` does not know how to set
   each throw a `SimulatorError`.
9. **The payoff table.** For a named position: each cell's outcome equals what `rebuild`, `choose`
   and the turn give when the test does them itself with the same seed; the rows are the view's
   legal actions and the columns are as 6.8 says; the table equals its own JSON copy; the same
   inputs give the same table. A named position where a set traps the looking side records the
   switch rows as refused. A rebuild that throws makes `payoffTable` throw an `AdapterError`.
10. **The score and the rule.** On hand-made tables: a row that is lower than another in every
    column of every sample is never chosen; the same table and seed give the same row; the rule's
    parameters are the table, the scores and a seed.
11. **The failure measurement** of 6.12 is run at its full size once the look-ahead exists and
    before any look-ahead agent is built, and its counts are recorded in a decision. More than 5
    decisions failing in 6,000: the builder stops and asks the owner. At a very small size it is a
    test that the command runs and counts a failure caused on purpose.
12. **The agents play.** Each of the four plays seeded games in the arena at a small size with no
    compromised game, and each record replays (`replayGame`). A named test for each failure of 6.10
    (the tracker, the set table, the calculator, the rebuild) shows that the game is compromised,
    has no winner and records the reason and the detail.
13. **The same rule, different knowledge.** Over seeded games, the deciding code of
    `belief-max-damage`, given beliefs that hold only the true set of each opposing Pokémon, is
    compared with `oracle-max-damage` at every ordinary move request. Every decision where they
    differ is grouped by cause, and the groups and counts are recorded. Agreement under 95%: the
    builder stops and asks the owner. `max-damage` uses the same deciding code with its fixed guess
    in place of the beliefs, and a test shows that.
14. **No memory across games.** For each of the four agents: one instance plays game A and then
    game B; a fresh instance plays game B; the two records of game B are equal.
15. **Determinism.** A sample of games of each of the four agents is played twice and the records
    are equal. One game's log hash per agent is pinned, so that Windows and Linux are shown to
    agree.
16. **Oracle separation.** A game with `oracle-look-ahead` on either side is labelled `oracle` and
    is written to the `oracle/` folder; the writer refuses it in `player/`.
17. **The ladder suite.** At a very small size it writes its folders and refuses an existing one.
    The seed ranges of 6.11 do not overlap, and `--seeds` selects the range. A match made to have
    more than 5% of its pairs incomplete, by a faulty agent, is not reportable: its summary and its
    printed line hold no mean and no interval. The summary lists the comparisons of 6.12, and
    breaks compromised games down by reason and by detail.
18. **Inspect.** On a game from the suite at a very small size, the command writes the document of
    6.13 for each of the four agents. On a record with one choice changed it exits non-zero and
    writes nothing.
19. **Stage 0 and Stage 1 hold.** `npm run repro` passes, and the full tier passes in CI on Windows
    and Linux. The baseline suite prints the three lines of decision 0025.
20. **The reporting run.** The ladder is run on the reporting seeds at the numbers of 6.12, from a
    clean tree, and a decision records every line, the time it took, `K`, and the comparisons. The
    hard floor of section 5, point 3, is met, or the builder stops and asks the owner.

How the goals of section 2 are met:

| Goal | Met by | Tests |
| --- | --- | --- |
| 1. The tracker's view, checked against truth | 6.2, 6.3 | 2 |
| 2. A player's view built only from what the agent is handed | 6.1, 6.4 | 1, 3 |
| 3. Beliefs from the generator and the stream, scored against truth | 6.5, 6.6, 6.12 | 4, 5, 6 |
| 4. A rebuilt position, with a floor on its fidelity | 6.7 | 7, 8 |
| 5. A payoff table of simulator outcomes, scored separately | 6.8 | 9, 10 |
| 6. The agents, measured on seeds nothing was tuned on | 6.9, 6.11, 6.12 | 12, 13, 15, 17, 20 |
| 7. A command that shows a decision | 6.13 | 18 |
| 8. Failures compromise the game and are counted; the rate is measured first | 6.10, 6.12 | 11, 12, 17 |

What guards each anti-goal:

| Anti-goal | Guard |
| --- | --- |
| A player-view piece reads what a player could not know | Tests 1 and 3, the pinned exports of `payoff`, and the plain-data tests of Stage 1. That `payoff` itself only rebuilds and plays is held by review |
| A failure is followed by a value or a default choice | Tests 8, 9 and 12 |
| A number is reported on tuning seeds | Test 17 for the ranges; the use of the reporting seeds is held by review and by the record of 6.11 |
| A number for a match with more than 5% of pairs incomplete | Test 17 |
| The rule knows its opponent | Test 10 |
| An oracle result mistaken for a player-view result | Test 16 |
| The true set ruled out and not counted | Test 6 |
| A rung left out or reported without the rung below | Tests 17 and 20: the suite's list of matches and comparisons is fixed |
| A reused agent plays differently | Test 14 |

## 8. Stage 1 leftovers

Decision 0026 made the known gaps of `docs/STAGE1_SPEC.md`, section 11, inputs to this document.

- **Taken up.** That an agent keeps nothing across games was held by review alone
  (`docs/INFORMATION_BOUNDARIES.md`, section 4). Stage 2's agents hold a tracker and beliefs during
  a game, so test 14 now checks it for each of them. The three Stage 1 agents are not given the
  test.
- **Deferred again.** More constructed teams for `gen9ou` and `gen9nationaldexag`, and any change
  to a support level (decision 0026, point 2).
- **Stand as they are.** The import table covers `packages/` only; a cast reaches the simulator's
  object from a battle handle; `gen7randombattle` is checked against neither the calculator nor the
  tracker; the baseline may never meet a calculator error; `stream-rewritten`, `choice-refused` and
  `simulator-error` are tested only with replaced adapter functions. Stage 2 fixes none of these.
  If look-ahead games meet `stream-rewritten` often enough to show in the compromised counts, the
  builder reports it.

Nothing has to be done before Stage 2 starts.

## 9. Documentation

Brought up to date in the same pull requests as the code they describe:

- `docs/ARCHITECTURE.md`: the new packages, the import table, the changes of 6.2, and a section on
  what Stage 2 built.
- `docs/INFORMATION_BOUNDARIES.md`: what `payoff` may reach and why it is trusted, what the set
  table is built from, the new rows of the table in its section 6, and which Stage 2 rules a
  program enforces and which rest on review.
- `docs/REPRODUCING.md`: the new commands, what each proves and what it takes to run.
- `README.md`: the current stage and what BattleLens is not. It still is not a battle bot: nothing
  submits a choice to a real battle.
- `docs/FORMAT_SUPPORT.md` only if a `tracker` criterion changes (6.3). It is generated.
- One decision record for this specification (0027), one for each choice this document leaves to
  the builder, and one for each measurement and reporting run that sections 6 and 7 say is recorded.

## 10. Left to the builder

- The order of work and its division into waves, within this order: the tracked view, the player's
  view and `max-damage`; then the set table, beliefs, the belief measurement and
  `belief-max-damage`; then `rebuild` and its fidelity, the payoff table, the failure measurement,
  the two look-ahead agents, the full ladder and the inspect command. Each part's matches are run
  with `--matches` when the part is done.
- The exact text of types, the file layout inside packages, and the names of internal functions
  and of the two new error reasons.
- The fixed guess of `max-damage`.
- The size of the set table's sample above 200,000 teams, and whether the table is committed.
- Which changes of item and ability the beliefs treat as evidence.
- The rounding of opposing HP in a rebuild, and what stands in for each value a player cannot
  count.
- What a cell's outcome holds beyond the minimum of 6.8.
- **The score and the rule.** Chosen on the tuning seeds. The decision that records them lists
  every candidate tried with its numbers on the tuning seeds. A rule built on what the measured
  opponent does is not allowed (6.8).
- `K`, within 6.12.
- Sample sizes and seeds of tests, and the names of the commands' options beyond those given.

## 11. Known gaps

- **Rung 3 is a bundle.** Its score over rung 2 does not say how much comes from the simulator,
  from switching, from status moves or from the rule.
- **Rung 2 may not beat rung 1.** A max-damage agent uses only what the opposing sets do to the
  damage it deals. The beliefs matter more to the look-ahead, which also uses the opposing moves.
- **Who comes in is not chosen.** At a forced switch every rung takes the first listed Pokémon.
  The spike met such a request at about one decision in seven.
- **The opponent's unseen Pokémon and its Terastallization are not in the look-ahead.** The
  opponent can only switch to Pokémon that have appeared, and never Terastallizes in a rebuilt
  turn.
- **One turn.** The table says nothing about the turn after.
- **A rebuilt position is not the real one.** What a player cannot count is drawn again, and the
  fidelity floors of test 7 leave room for a turn in seven to differ in a player's view. The
  spike's fidelity fell as games went on.
- **The weights are per species** and ignore the rest of the team, and beliefs use no inference
  from damage or from the order of moves.
- **The `payoff` package is trusted.** It imports the simulator adapter. The boundary check keeps agents
  out of it, a test pins what the package exports, and review keeps the package to rebuilding and
  playing a turn.
- **The reporting seeds are protected by a record, not by a program.**
- **`calculator-error` is a wider label than its name** in Stage 2: the detail says which adapter
  failed (6.10).
- **200 pairs** in the look-ahead matches give an interval about 0.05 wide on each side near 0.5.
  A small difference between `look-ahead` and `belief-max-damage` may not be resolved.
- **One format.** Nothing here is a statement about any format but `gen9randombattle`.
