# 0015. Gen 9 Random Battle reaches level 1; OU and National Dex AG get their note

Date: 2026-12-02. Status: accepted.

## Context

Decision 0004 left two things open until the mechanical tests existed and had passed at full-tier
sizes in CI on both systems: the promotion of `gen9randombattle`, and the note "mechanical checks
pass on one team source" for `gen9ou` and `gen9nationaldexag`. By S0-14, six of the seven level 1
criteria were recorded as met for `gen9randombattle`. The seventh, team coverage, reads for a
generated-team format: "the format's own generator across the seeded sample". The handoff does not
say what evidence shows it, so the question went to the project owner.

## What the full tier does

Every Gen 9 Random Battle team in the five mechanical tests comes from `randomTeam` in
`packages/testkit/src/random.ts`, which calls the simulator's own generator for the format with a
seed. None of the five gives that format a fixture or a handwritten team. At full-tier sizes:

| Test | File in `packages/testkit/test/` | Sample | Generated teams |
| --- | --- | --- | --- |
| Experiment A, playouts | `experiment-a.test.ts` | 40 playouts | 80 |
| Legal actions | `legal-actions.test.ts` | 20 games | 40 |
| Clone fidelity (B2) | `experiment-b.test.ts` | 60 games | 120 |
| Differential | `differential.test.ts` | 400 matchups | 800 |
| Tracker | `tracker.test.ts` | 60 games | 120 |

The full tier passed on `windows-latest` and `ubuntu-latest` in the Nightly workflow run on commit
`e649525` (run 47032146991).

## Decision

1. **Team coverage is met for `gen9randombattle`.** The project owner ruled on 2026-12-02 that the
   full tier is the evidence: the sample above is "the format's own generator across the seeded
   sample". No further test is added for it.
2. **`gen9randombattle` is at level 1, mechanically validated.** All seven criteria are met, and
   level 1 is its Stage 0 target.
3. **`gen9ou` and `gen9nationaldexag` carry the note "mechanical checks pass on one team source"**
   and stay at level 0. Their five mechanical criteria are recorded as met: the same five tests run
   in both formats on the fixture teams at full-tier sizes and passed in the same runs. Calculator
   coverage and team coverage are recorded as not met. The calculator coverage test covers
   `gen9randombattle` only (decision 0008, points 4 and 5), and the four fixture teams are one source, where
   level 1 needs at least six distinct teams from at least two independent sources.
4. The other formats (`gen9nationaldex`, `gen9nationaldexmonotype`, `gen9monotype`, `custom`) are
   unchanged: level 0, nothing recorded as met. Experiment A validates teams in the first three and
   runs playouts in `gen9nationaldex`, but none of them runs all five tests.

## What this does and does not show

- For `gen9randombattle`, the criterion `team-legality` rests on Experiment A's playouts: 40 games
  on generated teams finish with zero errors. Generated teams are not passed through the team
  validator, in round 2 or here. Experiment A's legality table (`out_a.txt`) covers the fixture teams
  in the constructed-team formats only.
- No test asserts that the generated teams differ from each other. The clone test asserts that its
  60 game numbers are distinct, and nothing more is checked. The "generated teams" column counts
  teams drawn, not distinct teams.
- In `gen9ou` every test except the legality table plays one pair of fixture teams, and
  `gen9nationaldexag` another pair. "One team source" understates how narrow that is: it is two teams
  per format.
- A level says that the listed tests pass on the pinned packages. It says nothing about analysis
  quality, which levels 2 to 4 will cover once they have criteria.

## Consequences

- `docs/FORMAT_SUPPORT.md` was regenerated from the registry in the same change.
- A second team source for the constructed-team formats is to be supplied by the project owner. Until
  then neither format can be promoted, and no team is invented or downloaded.
- The promotion holds only while the full tier keeps passing. The Nightly workflow runs it on both
  systems once the workflow file is on the default branch.
