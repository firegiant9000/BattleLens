# 0019. A per-side `choose`, and the agent types in `core`

Date: 2026-12-03. Status: accepted.

## Context

`docs/STAGE1_SPEC.md` section 6.2 lists the changes Stage 1 makes to Stage 0 packages. The second
wave of the Stage 1 implementation plan (tasks S1-06 to S1-08) takes items 3, 4 and 5: `choose` in
`sim-adapter`, the two moves into `core` (`LegalAction` and `mulberry32`), and the player-view
interface types of section 6.3. No arena and no `agents` package exist yet; wave 3 builds them. This
record says what the wave decided where the specification left the choice to the builder, and what it
measured.

## Decision

1. **Why `choose` exists.** The simulator refuses to take a side's choice back in exactly the
   positions where it also refuses choices. `Side.choose` sets `choice.cantUndo` when a Pokémon that
   `maybeDisabled` has a move recorded in singles (`dist/sim/side.js:589`) and when a Pokémon that
   `maybeTrapped` has a switch recorded (`dist/sim/side.js:739`). A later `choose` or `undo`
   on that side then returns "Can't undo: A trapping/disabling effect would cause undo to leak
   information" (`dist/sim/side.js:889-890`). The arena therefore cannot ask a side again through
   `step`, which submits every side's choice in one call, without restoring a snapshot, and a
   restore loses the request the simulator had just updated (Arena Trap's `trapped: true`,
   Imprison's `disabled`).
   `choose(battle, side, action)` submits one side, so the refused side can be asked again with the
   other side's accepted choice still standing.
2. **`step` is unchanged.** `step` and `choose` submit through one private function in
   `packages/sim-adapter/src/battle.ts`. `step` keeps its interface and its behaviour; its existing
   tests are untouched.
3. **What `choose` throws.** `SimulatorError` when the battle has ended, when the side has no pending
   request (it is waiting), or when the side's choice is already recorded (`isChoiceDone`).
   `IllegalChoiceError` when the simulator refuses the choice, or accepts the move but drops its
   modifier.
4. **A refusal and a dropped modifier are different.** After a refusal the battle is as the
   simulator left it: the refused side's request is updated, the other side's accepted choice stands,
   and `choose` can ask the refused side again. A dropped modifier is not a refusal: the simulator has
   already recorded the plain move, so that side cannot be asked again, and a second `choose` throws
   `SimulatorError` ("already chosen"). Under section 6.6 a dropped modifier on an action not flagged
   `possiblyIllegal` compromises the game (`choice-refused`), so the arena never needs to ask again in
   that case. When the dropped modifier comes from the last side to choose, the turn does not run, and
   the battle cannot be advanced by `choose` or `step`; a snapshot has to be restored. The doc comment
   of `choose` says this.
5. **Two tests differ from the plan's snippets**, both because of what the simulator does, not to make
   a test pass. The Arena Trap test leads with Blissey: Dugtrio's Earthquake knocks out a lead
   Pikachu, which forces a switch, so the turn counter would not advance. The dropped-modifier test
   calls `choose` once and checks that the plain move stays recorded, because a second call is
   "already chosen" (point 4).
6. **`choose` and `step` agree.** Three seeded `gen9randombattle` games, played with `choose` (p1,
   then p2) and with `step`, give the same `logOf` apart from the simulator's wall-clock `|t:|`
   lines. The first version of the test compared those lines too and failed once when a game
   crossed a second boundary, so they are now left out, as in `adapter.test.ts`. The eight tests
   are in `packages/sim-adapter/test/choose.test.ts`.
7. **Two moves into `core`.** `LegalAction` moves to `packages/core/src/types.ts`, and `sim-adapter`
   re-exports it. `mulberry32` moves to `packages/core/src/random.ts` with its body and doc comment
   unchanged; `testkit` re-exports it, and `playout.ts` and `tracker-game.ts` import it from `core`.
   There is one generator, and `agents` can use `LegalAction` and `mulberry32` through `core` alone.
   Its test is `packages/core/test/random.test.ts`.
8. **The agent types.** `packages/core/src/agent.ts` holds `JsonValue`, `JsonObject`, `AgentInfo`,
   `GameStart`, `PlayerObservation` and `PlayerAgent`, with the field comments of section 6.3. They
   are type-only exports of `@battlelens/core` (`packages/core/test/agent.test.ts` checks them). No
   package uses them yet.
9. **Wave 2 is stacked on `stage1/gen7-ultra`.** Pull requests #11 and #12 were still open, so this
   wave's branch (`stage1/choose`) branches from the wave-1 branch. The owner chose this.
10. **The Nightly schedule is still open.** Decision 0017 point 4 and decision 0018 point 8 left it
    open. `nightly.yml` reached `main` at 05:41 UTC on 2026-12-03, and no run with the `schedule`
    event has appeared. The 07:17 UTC slot of 2026-12-04 had not passed when this was written. The
    check is repeated after it; no cause is established.

## What this does and does not show

- Measured with `npm run repro` on Windows at `ebec9fb`: `repro: OK, 4 steps passed`, 33 test files
  and 762 tests (30 and 752 at the start of the wave), 88 preserved files, and 74 files in the
  boundary check (69 before). No pinned count in an existing test changed.
- CI and Nightly runs for this branch do not exist yet. A document cannot name a run of its own
  commit; the pull request body will name them, and nothing here claims that CI or the full tier ran
  for this wave.
- `choose` is tested against Arena Trap and Imprison, the two refusals the plan names. It is not
  shown for every refusal the simulator can produce.

## Known gaps

- Nothing calls `choose` yet except its tests. The arena (wave 3) is the first user, so the
  re-ask loop of section 6.6 is not exercised.
- The agent types are not enforced by anything but the type checker. The plain-data copying of
  section 6.3 belongs to the arena and is not built.

## Consequences

- `docs/ARCHITECTURE.md`, `docs/INFORMATION_BOUNDARIES.md` and `docs/REPRODUCING.md` are updated in
  the same change.
- Wave 3 builds `agents` and the arena on `choose`, `LegalAction`, `mulberry32` and the types of
  `core`, without importing `testkit` or `sim-adapter` into an agent.
