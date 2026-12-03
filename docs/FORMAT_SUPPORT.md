# Format support

<!-- Generated from packages/formats/src/registry.ts by `npm run docs:formats`. Do not edit by hand:
     a test compares this file with the registry. -->

BattleLens gives every format a support level. A format holds a level only when every criterion for
that level is met. The registry in `packages/formats` is the source of this page, and a test fails
when a format is at level 1 or above with an unmet criterion.

## Levels

| Level | Name | Meaning |
| --- | --- | --- |
| 0 | recognized | The format is registered. Nothing is claimed about it. |
| 1 | mechanically validated | Every level 1 criterion below is met. |
| 2 | analytically supported | Criteria not defined yet. |
| 3 | strategically supported | Criteria not defined yet. |
| 4 | competitively benchmarked | Criteria not defined yet. |

## Level 1 criteria

A format is promoted to level 1, mechanically validated, only when all of these are met. A criterion
is marked met only after its test has passed at full-tier sizes (`npm run test:slow`) in CI on Windows
and on Linux.

| Criterion | Requirement |
| --- | --- |
| team-legality | The team legality test passes in the format at full-tier sizes. |
| legal-actions | The legal-action test passes in the format at full-tier sizes. |
| clone-fidelity | The clone fidelity test passes in the format at full-tier sizes. |
| differential | The simulator-against-calculator differential test passes in the format at full-tier sizes. |
| tracker | The tracker acceptance test passes in the format at full-tier sizes. |
| calculator-coverage | The calculator coverage test passes for the format. |
| team-coverage | A constructed-team format is tested with at least six distinct teams from at least two independent sources. A generated-team format is tested with the format's own generator across the seeded sample. |

Level 1 for a constructed-team format needs at least six distinct teams from at least two independent
sources. The four handwritten fixture teams in this repository count as one source.

Levels 2 to 4 have no criteria yet, so no format can be placed above level 1.

## Current level of each format

| Format | Teams | Level | Stage 0 target | Note |
| --- | --- | --- | --- | --- |
| `gen9randombattle` | generated | 1, mechanically validated | 1, mechanically validated |  |
| `gen7randombattle` | generated | 0, recognized | 0, recognized | added in Stage 1 for the arena; not checked against the calculator or the tracker |
| `gen9ou` | constructed | 0, recognized | 0, recognized | mechanical checks pass on one team source |
| `gen9nationaldexag` | constructed | 0, recognized | 0, recognized | mechanical checks pass on one team source |
| `gen9nationaldex` | constructed | 0, recognized | 0, recognized |  |
| `gen9nationaldexmonotype` | constructed | 0, recognized | 0, recognized |  |
| `gen9monotype` | constructed | 0, recognized | 0, recognized |  |
| `custom` | unspecified | 0, recognized | 0, recognized | placeholder for user-defined rule sets; no check is defined for it |

The Stage 0 target is the highest level Stage 0 may give a format. Every format with a target of 0
stays at level 0 in Stage 0, whatever its tests show.

Level 1 targets in Stage 0: `gen9randombattle`.

## Level 1 criteria met by each format

| Format | team-legality | legal-actions | clone-fidelity | differential | tracker | calculator-coverage | team-coverage |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `gen9randombattle` | met | met | met | met | met | met | met |
| `gen7randombattle` | not met | not met | not met | not met | not met | not met | not met |
| `gen9ou` | met | met | met | met | met | not met | not met |
| `gen9nationaldexag` | met | met | met | met | met | not met | not met |
| `gen9nationaldex` | not met | not met | not met | not met | not met | not met | not met |
| `gen9nationaldexmonotype` | not met | not met | not met | not met | not met | not met | not met |
| `gen9monotype` | not met | not met | not met | not met | not met | not met | not met |
| `custom` | not met | not met | not met | not met | not met | not met | not met |
