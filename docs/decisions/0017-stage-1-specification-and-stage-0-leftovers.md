# 0017. The Stage 1 specification, and the Stage 0 leftovers

Date: 2026-12-03. Status: accepted.

## Context

Stage 0 was merged into `main` at `ed63e17`. It left four things open, which
`docs/STAGE1_SPEC.md` section 8 puts in a small first wave before any arena work: `npm run repro:full`
had never been run as one command; the owner had not confirmed the ruling in decision 0015 about
`gen9ou` and `gen9nationaldexag`; the nightly schedule could not start until its workflow file was on
`main`; and two upstream issue drafts were unfiled. This record closes that wave (task S1-01 of
the Stage 1 implementation plan). It changes no code under `packages/`, `scripts/` or `bench/`.

## Decision

1. **The specification and the plan are the basis of Stage 1.** The project owner approved
   `docs/STAGE1_SPEC.md` on 2026-12-03 and the implementation plan on the same day. The
   specification is in the repository; the plan is a working document and has been kept outside it
   since Stage 2. Where the specification says "the builder decides", the choice is recorded in a
   decision from 0018 on.
2. **`npm run repro:full` passes as one command on Windows.** Run on the development machine
   (Windows 11, Node 22) on 2026-12-03, on the code of `ed63e17` with the specification and the plan
   in the tree as untracked files: exit code 0 and `repro: OK, 4 steps passed`.

   | Step | Result |
   | --- | --- |
   | `typecheck` | passed |
   | tests, full tier | 30 test files, 743 tests passed, in 193 seconds |
   | `verify-preserved` | 88 files match `experiments/MANIFEST.sha256` |
   | `check-boundaries` | 69 files checked |

3. **The Nightly workflow runs `npm run repro:full`.** Its last step was `npm run test:slow`. The
   one command contains that step and adds the type-check, the preserved-file check and the boundary
   check, so the workflow now verifies `repro:full` on Windows and Linux each night and whenever the
   workflow file changes. The first such run is Nightly run 47053732759 at `69fb9fd`, started by the
   push of this change: `repro: OK, 4 steps passed` on `windows-latest` and on `ubuntu-latest`, with
   30 test files and 743 tests at the full tier on each. The run was added to this record in the
   commit after `69fb9fd`, since a document cannot name a run of its own commit.
4. **The schedule has not fired yet, and could not have.** The workflow file reached `main` with the
   merge `ed63e17` at 05:41 UTC on 2026-12-03, and the schedule is `17 7 * * *`, so its first slot is
   07:17 UTC on the same day. At 06:40 UTC, `gh run list --workflow nightly.yml --event schedule`
   listed no run. The one Nightly run on `main` so far (47044485611, green on both systems) was
   started by the merge, which changed the workflow file. A second check at 07:03 UTC listed none
   either. This item stays open: the check is repeated in the next wave, and that wave's decision
   record says what it shows.
5. **The owner confirms the ruling in decision 0015, point 3.** On 2026-12-03 the project owner
   confirmed it as written: the five mechanical criteria are recorded as met for `gen9ou` and
   `gen9nationaldexag`, on two fixture teams each, and both formats stay at level 0 with the note
   "mechanical checks pass on one team source". Nothing in the registry or in
   `docs/FORMAT_SUPPORT.md` changes.
6. **The two upstream issue drafts in `docs/upstream/` stay unfiled** until the owner approves
   filing them.

## What this does and does not show

- The Windows run of point 2 is one run on one machine, not a CI run. The CI evidence for
  `repro:full` on both systems is the one Nightly run of point 3.
- Point 4 records that nothing has gone wrong with the schedule, not that the schedule works. GitHub
  can start a scheduled run late, and stops schedules in a repository with no activity for 60 days.
- The confirmation in point 5 is of the record, not of the formats. Decision 0015's own limits
  stand: each of the two formats is tested on one pair of fixture teams, and neither can be promoted
  until the owner supplies a second team source.

## Consequences

- `docs/REPRODUCING.md` is updated in the same change: what the Nightly workflow runs, the rows for
  `npm run test:slow` and `npm run repro:full`, and the list of runs behind the table.
- In run 47053732759 the three steps the workflow gained took 1.0 second together on Windows and
  0.8 seconds on Linux, beside 316 and 258 seconds for the full tier. The job's time limit of 30
  minutes is unchanged.
- The nine `stage0/*` branches are kept, by the owner's decision on 2026-12-03.
