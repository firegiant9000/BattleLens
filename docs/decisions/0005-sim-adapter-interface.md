# 0005. The simulator adapter's interface, the fixture teams and the test tiers

Date: 2026-12-02. Status: accepted.

## Context

S0-06 asks for `sim-adapter` with `create`, `snapshot` (string), `restore` (string only),
`legalActions(battle, side, view)`, `step` and seeded team generation, and for a port of round-2
Experiment A. The handoff leaves open what a battle looks like outside the adapter, what `step` does
with an incomplete or refused set of choices, how a possibly illegal switch is reported, where the
fixture teams and the ported tests live, and how the two test tiers are selected.

## Decision

1. **Opaque battle handle.** `SimBattle` is a branded type with no members. Outside the adapter a
   battle is read and advanced only through the adapter's functions (`statusOf`, `logOf`,
   `legalActions`, `step`), and it crosses a package boundary only as a snapshot string. At run time
   the handle is the simulator's own object, so the wrapper costs nothing. Later tasks add read
   functions as they need them.
2. **Default import only.** The simulator is a CommonJS package, and plain Node gives an ES module
   only its default export. Named value imports work under Vitest and fail under `node --import tsx`,
   which is how scripts and benchmarks load package code (decision 0003). The adapter therefore uses
   `import ps from 'pokemon-showdown'` for values and named imports for types only. A test loads the
   adapter in a Node child process to keep this true.
3. **Nothing the simulator would default is accepted.**
   - A format id must be the exact id of a simulator format. An unknown id and an alias (`ou`) are
     both `SimulatorError`.
   - `create` handles singles only, and requires each team to unpack to at least one Pokémon. Given
     an empty or unreadable team the simulator would generate a random one from a seed of its own.
   - `create` does not validate a team against the format; `validateTeam` does. Experiment A plays
     National Dex with a team that format bans.
   - `generateTeam` requires a seed and a format that has a team generator.
   - Seeds are passed as `a,b,c,d` text, which is what the simulator turns a four-number array into.
     No cast is needed, and the random streams are those of round 2.
4. **`step` is strict.** Exactly the sides with a pending request must be given an action. A missing
   action, an action for a waiting side, and any action after the battle has ended throw
   `SimulatorError` before anything is submitted. The check for a waiting side is needed: the
   simulator runs the turn as soon as the last required choice arrives, so an action submitted for a
   waiting p2 would be accepted as p2's choice at the next decision point. `IllegalChoiceError`
   therefore always means that the simulator weighed a choice from a side that had to act and did not
   take it as asked. Either it refused the choice, and the error carries the simulator's reason when it
   gave one, or it accepted the choice without the modifier it was given, which `step` reports
   before the turn runs (added by decision 0007). After a refusal the battle is as the simulator left it
   (the other side's accepted choice may still be recorded), so a caller that wants to go on restores
   a snapshot. Undoing the accepted choice was not attempted, because the simulator forbids undo in
   some positions. A wrong argument type (a parsed object given to `restore`, an unknown view) is a
   `TypeError`, as in `core`.
5. **`legalActions` and the view.** Actions are listed in round 2's order: each move followed by its
   Mega and Tera variants, then Z-Moves, then switches. With `view: 'omniscient'` a `maybeTrapped`
   request is resolved from the Pokémon's real `trapped` state. With `view: 'player'` only the request
   is read, and the switches of a `maybeTrapped` request carry `possiblyIllegal: true`. In a
   `maybeDisabled` request the moves that the request shows as usable carry the flag, Z-Moves
   excepted (added by decision 0007). The result
   type is `LegalAction`, an `Action` with that optional flag, so it can be passed to `step` as is.
   A request that offers Ultra Burst, Dynamax or the X/Y Mega choices throws `SimulatorError`, because
   `Action` cannot express them yet and leaving them out would make the list silently incomplete.
6. **Snapshot text is not canonical.** A battle and its restored copy hold the same data, but the
   simulator writes the copy's top-level keys in another order. Snapshots are compared as parsed data.
7. **Fixture teams.** The four round-2 teams are `fixtures/teams/*.txt` in the simulator's export
   format, listed in `fixtures/teams/teams.json` with their source, "handwritten test fixture". All
   four share one source id. Their packed form was checked once to equal the packed teams of
   `experiments/round2/lib/teams.js`.
8. **Where tests live.** `packages/sim-adapter/test/` holds the adapter's unit tests, with small
   inline teams. Ports of the experiments need the fixture teams and the game drivers, which are in
   `testkit`, so they are in `packages/testkit/test/`.
9. **Tiers.** `npm test` is the smoke tier. `npm run test:slow` runs the same tests with
   `vitest.slow.config.ts`, which sets `BATTLELENS_TIER=full`. A test asks `tierSize({ smoke, full })`
   for its sample size; any other value of the variable is an error. Only sizes differ between tiers.

## Consequences

- Experiment A's two final checks ("Z-Move no longer offered", "no Mega option remains") were made in
  round 2 while the side was waiting, on an empty list, and could not fail. The port makes them on real
  move requests.
- At full size the port reproduces round 2 exactly: 40 of 40 playouts finish in each of the four
  formats, with the same average turn counts as `out_a.txt` (74.6, 77.8, 72.8, 55.9), measured on
  Windows. The averages are printed, not asserted; one playout's exact record is asserted in both
  tiers, which pins the seeds and the order of the random draws.
- When this record was written, an omniscient `legalActions` did not resolve `maybeDisabled` (a move
  disabled by a hidden source, such as Imprison). S0-08 showed that it must, and it now does: see
  decision 0007.
- The nightly workflow that runs `npm run test:slow` is not added by this task. It was added later,
  as `.github/workflows/nightly.yml`.
