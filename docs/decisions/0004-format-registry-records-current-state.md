# 0004. The format registry records the current state, and the document is generated from it

Date: 2026-12-02. Status: accepted.

## Context

S0-05 asks for a format registry with levels 0 to 4, an entry per format that records which level 1
criteria are met, a test that `docs/FORMAT_SUPPORT.md` matches the registry, and a test that no format
is at level 1 or above with an unmet criterion. The handoff names `gen9randombattle` as the only
level 1 target and gives `gen9ou` and `gen9nationaldexag` the note "mechanical checks pass on one team
source". S0-05 comes before the tasks that port those checks (S0-06 to S0-10), so at this point no
check has run in this repository.

## Decision

1. The registry states what is true now, not what Stage 0 aims for. Every format is registered at
   level 0 with all seven level 1 criteria unmet. The aim is a separate field, `stage0Target`: 1 for
   `gen9randombattle`, 0 for every other format.
2. Level 1 has seven criteria: the five full-tier checks (`team-legality`, `legal-actions`,
   `clone-fidelity`, `differential`, `tracker`), `calculator-coverage` and `team-coverage`. A
   criterion is switched to met only after its test has passed at full-tier sizes in CI on Windows and
   on Linux. `gen9randombattle` moves to level 1 in the commit that switches its last criterion.
3. The note "mechanical checks pass on one team source" is added to `gen9ou` and
   `gen9nationaldexag` when it has become true: after the five mechanical checks have passed on the
   fixture teams at full-tier sizes in CI. Until then the two entries carry no note. Both stay at
   level 0 either way.
4. `registryProblems()` reports a format at level 1 or above with an unmet criterion, a format above
   level 1 (levels 2 to 4 have no criteria yet), a format above its Stage 0 target, and a duplicate
   id. A test requires the list to be empty for the real registry and non-empty for each bad case.
5. `docs/FORMAT_SUPPORT.md` is generated: `npm run docs:formats` writes the output of
   `renderFormatSupport()`. The test compares the whole file with that output, byte for byte.
6. The registry holds no simulator fact (display names, gimmick rules, bans). Those come from the
   simulator through `sim-adapter`. An entry holds the id, where teams come from, the level, the
   target, a note and the criteria.
7. The meanings of levels 2 to 4 are written as "Criteria not defined yet", because the handoff
   gives only their names.

## Consequences

- The document cannot drift from the registry, and nobody edits it by hand.
- Promotion is a visible change to one file, and the test rejects a promotion the criteria do not
  support or that Stage 0 does not allow.
- Item 3 leaves part of the S0-05 description open until the mechanical checks exist. It is closed
  together with the `gen9randombattle` promotion near the end of the stage.
