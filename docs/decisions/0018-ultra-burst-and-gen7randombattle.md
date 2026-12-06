# 0018. Ultra Burst, and `gen7randombattle`

Date: 2026-12-03. Status: accepted.

## Context

`docs/STAGE1_SPEC.md` section 6.2 lists the changes Stage 1 makes to Stage 0 packages. The first wave
of the Stage 1 implementation plan (tasks S1-02 to S1-05) takes items 1, 2, 6 and 7: the `ultra` modifier, Ultra
Burst in `legalActions` and `step`, the format `gen7randombattle`, and the two `testkit` tests
extended to it. This record says what the wave decided where the specification left the choice to the
builder, and what it measured.

## Decision

1. **The `ultra` modifier.** `MoveModifier` in `packages/core` is now `'mega' | 'zmove' | 'ultra' |
   'terastallize'`, and an Ultra Burst is written `move N ultra`. `legalActions` lists each move
   plain, then with `mega`, `ultra` and `terastallize` where the request offers them, then Z-Moves,
   then switches. `canUltraBurst` no longer throws.
2. **Where the simulator records it.** The pinned simulator records an Ultra Burst in the action's
   `mega` field (`dist/sim/side.js:581`, `mega: mega || ultra`). `step` therefore reads the recorded
   `mega` field when it checks that an `ultra` choice kept its modifier, and `droppedModifier` keeps
   `ultra` when the simulator recorded `mega`. This replaces what decisions 0005 and 0007 say about
   a request that offers Ultra Burst throwing; they are not edited. A dropped `ultra` on a forced move (a Dragonite locked
   into Outrage) is an `IllegalChoiceError`, as it is for `mega` and `terastallize`.
3. **Dynamax and the X and Y Mega choices still throw.** `canDynamax`, `canMegaEvoX` and
   `canMegaEvoY` are unchanged. The Dynamax test uses `gen8randombattle`, which offers `canDynamax`
   in its first request, so no other format was needed for it.
4. **`gen7randombattle` is registered** with generated teams, level 0, Stage 0 target 0 and the note
   "added in Stage 1 for the arena; not checked against the calculator or the tracker". It was
   registered with `NOTHING_MET` and is set to `GEN7_MET` after the runs named below (S1-05 Step 4).
   `docs/FORMAT_SUPPORT.md` is regenerated each time.
5. **The pinned counts of the rejection test.** The test's `MODIFIERS` gained `ultra`, so the universe
   of candidates is 26. The counts for `GAME_0` are unchanged (149 points, 1065 accepted, 447
   refused). The forced-move test's count of dropped modifiers changed from 2 to 3: the forced move
   chosen with `ultra` is also a dropped modifier, so the count of dropped modifiers includes it.
   Growing the universe from 25 to 26 also changed two pinned assertions whose text did not change:
   the team-preview case (`refused: 2 * UNIVERSE.length`, 50 to 52) and the Revival Blessing case
   (`refused: UNIVERSE.length - 1`, 24 to 25). The full-tier walks now try 26 candidates per decision
   point in every format, so their unpinned counts change too.
6. **Sample sizes for Generation 7.** The rejection test adds `gen7randombattle` with generated teams
   at `tierSize({ smoke: 4, full: 20 })`. The clone-fidelity property adds it at `tierSize({ smoke:
   10, full: 30 })`. Both keep their existing time limits (900,000 ms and 600,000 ms).

   | Test | Tier | Result | Time on Windows |
   | --- | --- | --- | --- |
   | Legal-action rejection, Generation 7 | full | 18715 listed actions accepted, 51303 other candidates refused, 15 dropped modifiers, no adapter finding | 44.5 s |
   | Clone fidelity, Generation 7 | smoke | 10 games, 86 checkpoints, no divergence | 1079 ms |
   | Clone fidelity, Generation 7 | full | 30 games, 309 checkpoints, no divergence | 3448 ms |

   The golden file and the B3 property are untouched.

   The Generation 7 walks do not count how many `ultra` actions they list, so they do not show that
   a generated team fielded a Pokémon that can Ultra Burst. Ultra Burst is covered by the named cases
   (Necrozma-Dusk-Mane holding Ultranecrozium Z) in `packages/sim-adapter/test/adapter.test.ts` and
   `packages/testkit/test/legal-actions.test.ts`.
7. **The branch is stacked on `stage1/spec`.** Pull request #11 (the specification) is still open, so
   `stage1/gen7-ultra` branches from `stage1/spec` at `1b732ea`. The owner chose this on 2026-12-03.
   The pull request for this wave targets that stack until #11 is merged.
8. **The Nightly schedule is still open.** Decision 0017 point 4 left it open. `nightly.yml` (cron
   `17 7 * * *`) reached `main` at 05:41 UTC on 2026-12-03, and its push run (47044485611) started at
   05:42 UTC. At 20:59 UTC the same day, `gh run list --workflow nightly.yml --event schedule` listed
   no scheduled run: the 07:17 UTC slot passed with no run, and the workflow's state is "active".
   GitHub can delay or drop scheduled runs under load; no cause is established. The check is repeated
   after the 2026-12-04 slot.

## What this does and does not show

- The times above are Windows measurements from one machine. At `05d5503`, CI run 47207050718 passed
  on Node 22 on Windows and Linux and in the Python job, and the Nightly run 47207050177 passed the
  full tier on `windows-latest` and `ubuntu-latest`, so the Generation 7 legal-action and
  clone-fidelity tests pass at full-tier sizes on both systems.
- On that evidence, `gen7randombattle` gets `GEN7_MET` (S1-05 Step 4): `legal-actions` and
  `clone-fidelity` are met, the other five criteria are not run for this format, and it stays at
  level 0.
- Item 8 records that no scheduled run has appeared, not that the schedule is broken.

## Known gaps

- `fieldableSpecies` (`packages/sim-adapter/src/dex.ts:70`) mirrors only `gen9randombattle`.
  Generation 7 teams in tests come from `randomTeam`, which uses the format's own generator. A test
  that needs "which species can this format field" for Generation 7 has no function for it.
- The calculator adapter stays Generation 9 only, and the tracker is not changed and is untested in
  Generation 7.

## Consequences

- `docs/REPRODUCING.md`, `docs/ARCHITECTURE.md` and `docs/INFORMATION_BOUNDARIES.md` are updated in
  the same change. At `92508f0`, `npm run repro` on Windows ends `repro: OK, 4 steps passed` with 30
  test files and 751 tests (743 before the wave), 88 preserved files and 69 files in the boundary
  check.
- The runs at `05d5503` are named above. The commit that sets `GEN7_MET` runs CI again; the pull
  request body names those runs, since a document cannot name a run of its own commit.
