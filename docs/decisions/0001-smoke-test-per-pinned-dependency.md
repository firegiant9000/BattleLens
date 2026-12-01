# 0001. One smoke test per package that owns a pinned dependency

Date: 2026-11-30. Status: accepted.

## Context

S0-01 asks for "one smoke test". S0-02 asks for CI on Windows and Linux "before any feature code",
because the pinned toolchain had only been run on Linux. The import rules allow `pokemon-showdown`,
`@smogon/calc` and the `@pkmn/*` packages to be imported by one package each, so a single test file
cannot touch all of them without breaking those rules.

## Decision

`sim-adapter`, `calc-adapter` and `tracker` are created in S0-01 with their pinned dependency and one
smoke test each (`packages/<name>/test/smoke.test.ts`). Each test imports its dependency and exercises
it once. The other Stage 0 packages are created by the task that first needs them.

## Consequences

- The first CI run shows whether every pinned runtime dependency installs, type-checks and runs on
  `windows-latest`, before anything is built on it.
- The lockfile contains every pinned runtime dependency from the first commit, so the S0-16 version
  check has something to compare from the start.
