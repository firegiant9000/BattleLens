# 0006. Clone fidelity tests: what is compared, and how round-2 Experiment B was ported

Date: 2026-12-02. Status: accepted.

## Context

S0-07 asks for ports of round-2 Experiment B, parts B1, B1b, B2 and B3, and for scripted Disable and
Taunt cases that round 2 did not assert. Its criterion is zero divergences between a battle and its
restored copy over the next four decisions, in three formats, and that all golden assertions pass.
Round 2's script read the simulator's objects directly. A test outside `sim-adapter` cannot (decision
0005), so the port needed a way to read ground truth, and several of round 2's steps had to be
expressed differently. This record says how. The tests are in
`packages/testkit/test/experiment-b.test.ts`; the golden values are in
`fixtures/golden/clone-fidelity.json`.

## Decision

1. **Two read functions in `sim-adapter`.**
   - `truthOf(battle)` returns ground truth as plain data: `{ weather, sides: { p1, p2 } }`. A side is
     `{ active, conditions, slotConditions }`, and the active Pokémon is `{ species, item,
     terastallized, moves: [{ id, pp, maxPp }], volatiles }`. A running effect reports only
     `duration`, `counter`, `move`, `hp` and `endingTurn`, and only those the simulator keeps for it.
     These are the fields the golden values needed, and no more. It is for tests and benchmarks.
   - `requestOf(battle, side)` returns the side's standing request as JSON text, or `null` when it has
     none. Two battles that are the same must have sent the same requests, and the request holds
     details that `legalActions` drops.
   - `truthOf` reads stored state only. It does not call the simulator's `getTypes()`, because that
     runs an event, and an event can draw from the battle's random generator when two handlers tie. A
     read that can change what happens next has no place in a fidelity test. So there is no `types`
     field, and round 2's "temporary type change (Tera)" check is made on `terastallized`. A test
     asserts that both functions leave the snapshot unchanged.
2. **B1 and B1b are regression tests, because the fault cannot be reached through the adapter.** Round
   2 found that battles restored from one parsed object share its `log` array. `restore` takes text
   only and refuses a parsed object, so the tests assert the consequences instead:
   - B1: stepping a clone leaves the original's log, state and snapshot text as they were; a second
     clone does not inherit the first clone's turn; 200 clones of one snapshot are identical after
     one step.
   - B1b: 300 clones of one snapshot all step without error, each starts from the snapshot's log
     length, and the original's log does not grow. Round 2 made its clones differ by reseeding each
     clone's random generator, which the adapter does not expose. The port gives each clone a
     different pair of legal actions and asserts that the outcomes differ.
3. **B2 is a fast-check property over the game number.** The game number seeds the battle, the teams
   of a Random Battle and every choice. Each game is played with random legal actions; every one to
   six decisions a copy is restored from a snapshot, and the original and the copy take the next four
   decisions together.
   - fast-check runs with the fixed seed 20261202, `noBias`, and `endOnFailure`, so a failure is not
     shrunk: a smaller game number is not a simpler game. The test asserts that the game numbers drawn
     are distinct, so the sample is as large as stated, and that every game reaches a checkpoint.
   - The seed of the four decisions after a checkpoint counts checkpoints per game. Round 2 counted
     across the whole format. Together with the different game numbers this means checkpoint counts
     are close to round 2's and not equal to them.
   - The comparison is stricter than round 2's, which compared logs and a few fields. Before every
     decision the two battles must give equal requests, legal actions under both views, status and
     ground truth. At the checkpoint and after the four decisions their whole snapshots must be equal
     as parsed data, log included, with the `|t:|` lines removed.
   - Two tests show the comparison can fail: for a copy that took a different action, and for a battle
     with the same teams under another seed. One test pins the checkpoint count of Random Battle game
     0, and with it the seeds and the order of the random draws.
4. **B3 keeps the script in the test and the expected values in the golden file.** A scripted line
   names its checkpoints. For each one the golden file holds expectations `{ name, at, equals }`:
   `name` states the mechanic, `at` is a path into `{ status, legal, truth }`, `equals` is the exact
   value. At a checkpoint a copy is restored, and every expectation is checked on the original and on
   every copy made so far. Copies made at earlier checkpoints are given every later action, so they
   keep following the original, and each must stay the same battle, at every later checkpoint and
   once more at the end of the line. A line fails if a golden checkpoint was not reached or was
   reached out of order. The three lines are round 2's, with its teams, seeds and actions, and the
   values are those of `experiments/round2/out_b.txt`. In the forced-switch line round 2 read the
   simulator's request state directly. The port checks the legal actions (p1 can only switch, p2
   has none) and the status against golden values; the request itself is compared only between the
   original and its copies.
5. **Disable and Taunt lines, new.** Each shows the move being withheld from the legal actions for
   the right number of turns, in the original and in every copy, and offered again afterwards. Their
   values were read once from the pinned simulator (pokemon-showdown 0.11.11) and checked against the
   rules of the moves: Disable used before the target moves leaves it disabled for the rest of that
   turn and three more; Taunt used before the target moves lasts that turn and two more. One value in
   the file was first written from the rules alone and was wrong: Thunder Wave at 31 of 32 after one
   use. The simulator showed 30, which is right, because its target Corviknight has Pressure, which
   takes a second PP. The file was corrected by hand to 30, and the expectation's name says why.
6. **Golden files.** They live under `fixtures/golden/`, with LF line endings, and are edited by hand
   with a reason. No test writes them.
7. **`randomActions` in `testkit`.** The action draw of `randomPlayout` was extracted so that B2 can
   use it: p1 draws first, a waiting side draws nothing, and it throws when neither side can act.
   Experiment A's pinned playout record still passes, so the draw order did not change.

## Consequences

- Measured on Windows, zero divergences in every run. Smoke tier: 20, 10 and 10 games give 168, 127
  and 126 checkpoints (Random Battle, National Dex AG, OU). Full tier: 60, 30 and 30 games give 571,
  392 and 397, against round 2's 533, 339 and 354. Linux is untested until CI runs.
- Checked once by hand, with a script that is not in the repository: given round 2's own game numbers
  and its format-wide checkpoint count, the adapter reaches exactly 533, 339 and 354 checkpoints
  (1,226, as in `out_b.txt`) with no difference in logs, readings or snapshots. The difference in
  counts above therefore comes from the choice of games and of the continuation seed, not from the
  adapter.
- The golden file holds 38 expectations over five lines. A golden value was changed on purpose once,
  and the test failed naming the line, the checkpoint, the mechanic and the battle it failed on.
- B4 and B5 of Experiment B are not ported; the handoff does not ask for them.
- `truthOf` reports one active Pokémon per side and a short list of effect fields. A later task that
  needs more adds it there, under the same rule: stored state only, no simulator event.
