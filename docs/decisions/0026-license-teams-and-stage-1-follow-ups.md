# 0026. The license, teams, and the Stage 1 follow-ups

Date: 2026-12-04. Status: accepted.

## Context

`docs/STAGE1_SPEC.md` (section 3) left two choices to the owner: whether the public repository has a
license, and whether any team is invented or downloaded. Decision 0025 listed both as open, with
the known gaps of spec section 11 and three clauses of spec section 7 that the tests showed only in
part. Stage 1 is merged on `main` at `2f56a2d`. This record gives the owner's answers.

## Decision

1. **The license is MIT** (`LICENSE`, copyright holder `firegiant9000`). The packages BattleLens
   uses at run time are MIT-licensed: `pokemon-showdown`, `@smogon/calc`, `@pkmn/client`,
   `@pkmn/protocol`, `@pkmn/data` and `@pkmn/dex` (the `license` field of each installed
   `package.json`). The packages under `packages/` stay `"private": true`; nothing is published to
   a registry.
2. **Teams are deferred to Stage 2.** `gen9ou` and `gen9nationaldexag` keep their one pair of
   fixture teams each, and the random formats keep generated teams. No team is invented or
   downloaded now. The Stage 2 specification decides whether it needs more constructed teams.
3. **The known gaps of spec section 11 stand** and are inputs to the Stage 2 specification. None is
   fixed here.
4. **Two of the three partial clauses of spec section 7 get tests** (task S1-27, on the branch
   `stage1/followups`):
   - 7.1: the boundary tests show that the `arena` and `oracle-agents` rows flag the imports they
     forbid and pass the ones they allow, not only through "the real repository passes".
   - 7.5: over the determinism sample, every game has its own battle seed, and in the two random
     formats every team is its own generated team.

   The key-name check of 7.2 stays on the top level of an observation, and the contents of the
   suite's manifest stay unasserted, as decision 0025 records.

## What was measured

`npm run repro` on Windows at `5ac2a3c`, the last test commit: `repro: OK, 4 steps passed`, 51 test
files and 965 tests (961 at `2f56a2d`; the four new tests are the boundary rows), 88 preserved
files, 108 files in the boundary check. The 7.5 assertions are added to an existing test, which
compares battle seeds by value.

## The baseline on `main`

`npm run bench:baseline` at the default 200 pairs, from a clean tree at `2f56a2d`, on Windows,
printed the same three lines as the two runs that decision 0025 records. The results are not
committed.

## Consequences

- `experiments/round2/package.json` has `"license": "ISC"`, which is npm's default. That file is
  hash-pinned, so it stays, and `LICENSE` supersedes it. The root and workspace manifests now say
  MIT (decision 0027).
- Decision 0025's "open" list is answered here: the license, teams, and spec section 11.
- `docs/STAGE1_SPEC.md` and the Stage 1 implementation plan still say "no license file". They are
  the record of what Stage 1 was asked to do and are not edited; this record supersedes that line.
