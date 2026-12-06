# 0027. Salted agent seeds and the Stage 1 review fixes

Date: 2026-12-05. Status: accepted.

## Context

A review of Stage 1 on `main` at `5788a5a` found that the agent-seed rule of decision 0024 (point 4)
lets an agent learn what spec 6.3 keeps from it. Task S1-28, on the branch `stage1/review-fixes`,
fixes that and a set of smaller findings. This record gives the new rule, why it replaces the old
one, what it does not close, and the other fixes. It amends spec 6.10 and 6.11 of
`docs/STAGE1_SPEC.md` where they define the agent seed and the manifest contents.

## Decision

1. **The rule.** An agent's seed in a match is the first 4 bytes, read big-endian, of SHA-256 over
   the text `${salt}:${battleSeed.join(',')}:${side}:${game}`.
   - The salt is 32 lowercase hex characters (128 bits). `playMatch` requires it, and `isSalt`
     checks it.
   - The baseline suite draws the salt with `randomBytes(16)` unless `--salt` is given, and writes
     it to each `manifest.json` as a top-level `salt`.
   - The same salt and the same pairs reproduce the records.
   - The record schema is unchanged: the seed is still `agents.<side>.seed`.
2. **Why.** The old rule was `4*h + side + 2*game`, over a public hash `h` of the battle seed. An
   agent could search the public suite seeds for the one that gives its own seed. That told it the
   pair index, the battle seed (so the simulator's rolls) and the opponent's team seed. This
   contradicted the "Random seed: player no" row of `docs/INFORMATION_BOUNDARIES.md`. The salt is
   never in `GameStart`, so the seed no longer points to anything an agent can look up.
3. **A collision check.** Before playing, `playMatch` checks that the four agent seeds of each pair
   differ. A collision has a chance of about 1 in 10^9. If one occurs, `playMatch` throws and asks
   for another salt.
4. **The limit.** The salt closes only the seed-inversion route. An agent could still infer its
   pair index or its opponent's team by keeping state between games, or with access to the
   simulator. Both are already "held by review" (decision 0024), and still are.
5. **Other review fixes**, one line each:
   - (a) `pairStatistics` resamples the complete pairs in ascending pair index.
   - (b) `MatchError` names the pair and the game, and keeps `cause` and the records already played.
   - (c) `playGame` snapshots and validates its configuration before `create`. An agent seed must be
     an integer from 0 to 4294967295, and `-0` is recorded as 0.
   - (d) An `AdapterError` with a throwing message or a foreign reason compromises the game as
     `calculator-error`, and `compromised` is a copy.
   - (e) The boundary checker flags `#` subpath imports in package sources, and the test of the
     `arena` row now includes `oracle-agents`.
   - (f) `replayGame` has two new structural rules, and a limit that a removed refusal is not seen
     (decision 0022, point 7).
   - (g) The `license` fields of the root and workspace manifests say MIT.
   - (h) The comments in `bench/suites/baseline/run.ts` and `bench/suites/throughput/run.ts` about
     `INIT_CWD` are corrected.

## Consequences

- Decision 0024 point 4 is superseded by this record. Its history stays.
- To reproduce a baseline run, the salt from its `manifest.json` is needed (`docs/REPRODUCING.md`).
- The license fields of the root and workspace manifests now say MIT, as decision 0026 chose.
