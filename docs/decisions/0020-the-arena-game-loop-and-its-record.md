# 0020. The arena game loop and its record

Date: 2026-12-03. Status: accepted.

## Context

The third wave of the Stage 1 implementation plan (tasks S1-09 to S1-12) builds the first agents and the first
arena code on the pieces of wave 2 (decision 0019): `choose`, `LegalAction`, `mulberry32` and the
player-view types of `core`. This record says what the wave built, what it decided where the
specification left the choice to the builder, and what it measured.

## Decision

1. **Two new packages.** `packages/agents` imports `core` only (boundary row `agents: ['core']`).
   `packages/arena` imports `core`, `formats` and `sim-adapter` (row `arena: ['core', 'formats',
   'sim-adapter']`). The `arena` source does not import `agents`; agents are handed to `playGame`
   as arguments. The arena tests import `@battlelens/agents` through the workspace link without a
   `package.json` entry, as other packages' tests import `@battlelens/testkit`.
2. **The two agents.** Both return the listed `LegalAction` object itself, so `possiblyIllegal` may
   ride along; the arena compares with `sameAction` (kind, slot, modifier) and `actionToChoice`
   ignores the flag. Both draw once per decision and throw on an empty list.
   - `random` (`id: 'random'`, version `'1'`, no settings, no datasets) makes one
     `mulberry32(game.seed)` generator per `start` and picks
     `legalActions[Math.floor(draw * length)]`.
   - `movesFirst` (`id: 'moves-first'`, version `'1'`, no settings, no datasets) picks uniformly
     within the first non-empty group of section 6.7: listed moves with a modifier, then listed
     plain moves, then everything listed. `possiblyIllegal` does not change the grouping.
3. **The record, as built** (`packages/arena/src/record.ts`). `GameRecord` has `schema: 1`; `label`
   (`'player'` or `'oracle'`); `format`; `seed`; `teams` (per side: `packed` and a `source`, either
   `generated` with a seed or `fixture` with an id); `agents` (per side: `kind`, `id`, `version`,
   `settings`, `datasets`, `seed`); `pair` (`{ index, game: 0 | 1 }` or `null`); `events` (per
   submission: side, the choice text, and an outcome of `accepted`, `refused` with a reason, or
   `failed` with a message); `result` (`ended`, `winner` as a side, `'tie'` or `null`, `turns`);
   `logHash`; `compromised` (`null`, or a reason, a side or `null`, a message and a detail); and
   `provenance` (`commit`, `dirty`, `node`, `os` with platform, release and arch, and `packages`).
   `provenanceOf(manifest)` leaves out the manifest's `createdAt`, cpu and command, so no
   wall-clock value is in a record. `choiceToAction` is the exact inverse of `actionToChoice` and
   throws a `TypeError` on anything else, including a slot that is not a safe integer.
4. **The `|t:|` lines.** The simulator writes a wall-clock `|t:|` line into the stream.
   `newLines` in an observation keeps them, as the side's own stream carries them. The record
   holds no log, only `logHash`, the SHA-256 hex of the lines that do not start `|t:|`, joined by
   a newline. So no wall-clock value reaches a record.
5. **The observation** (`packages/arena/src/observe.ts`). `playerObservation` reads `playerLogOf`,
   throws `StreamRewrittenError` unless the lines already handed (`SideStream.handed`) are a prefix
   of it, takes `newLines` as the lines after the prefix, reads the request with `requestOf` (which
   returns null when there is none; `playerObservation` then throws, with no default), lists
   `legalActions` with view `'player'`, and returns a `jsonCopy`. `handed` grows only after the observation is built.
6. **`playGame`** (`packages/arena/src/game.ts`) is the loop of section 6.5 for a game in which
   nothing goes wrong. It gets the format with `getFormat` (an unregistered format throws), creates
   the battle, and calls each agent's `start` once per game (an error there propagates). At each
   decision point it observes and asks every side that has a non-empty `'player'` list, all before
   any submission, then calls `choose` for p1 and then p2, with one `accepted` event per submission.
   It throws if the battle has not ended and no side has a legal action. The record has label
   `'player'`, `pair ?? null` and `compromised: null`; the seed, teams, agents and provenance are
   `jsonCopy`'d so the caller's objects are not aliased. A test (`game-order.test.ts`) wraps
   `choose` with a recorded call log and pins the order `ask p1, ask p2, choose p1, choose p2`; a
   mutated loop was shown to fail it.
7. **Helper seeds** (`packages/arena/test/helpers.ts`). `FOUR_FORMATS` is `gen9randombattle`,
   `gen7randombattle`, `gen9ou` and `gen9nationaldexag`. For game number `g`, `gameOptions` uses:
   battle seed `seed4(810_000 + g)`; for the random formats, generated teams from
   `seed4(820_000 + 2g)` (p1) and `seed4(820_000 + 2g + 1)` (p2), source `generated`; for the
   formats with team preview, the fixture teams (`gen9ou`: OU_A and OU_B; `gen9nationaldexag`:
   ND_A and ND_B), with A as p1 in an even game and B as p1 in an odd one, source `fixture`; and
   agent seeds `830_000 + 2g` (p1) and `830_000 + 2g + 1` (p2). `PROVENANCE` is a fixed value, so
   no git call is made. `set`, `team` and `fixedTeam` build test teams.
8. **Refusals and failures are wave 4.** Any error from `choose` or from an agent propagates out of
   `playGame` now. Tasks S1-13 and S1-14 build the re-ask loop, the compromised record and the
   `refused` and `failed` events, so `GameEvent` carries them in its type but nothing writes them.
9. **Carried to wave 4 (S1-13).** A dropped modifier is labelled `choice-refused` by the check of
   section 6.6, "the refused action is still on the new legal list", without matching message text.
   A dropped modifier from the last side to choose leaves the turn unrun (decision 0019 point 4);
   the game is then compromised, and that side is never asked again.
10. **Wave 3 is stacked on `stage1/choose`** (pull request #13), because #11, #12 and #13 are still
    open. The owner chose this.
11. **The Nightly schedule is still open.** Decision 0017 point 4, decision 0018 point 8 and
    decision 0019 left it open. No run of `nightly.yml` with the `schedule` event had appeared as of
    2026-12-03 22:50 UTC; the 07:17 UTC slot of 2026-12-04 had not passed when this was written. No
    cause is established.

## What this does and does not show

- Measured with `npm run repro` on Windows at `779c701`: `repro: OK, 4 steps passed`, 39 test files
  and 794 tests (33 and 762 at the start of the wave), 88 preserved files, and 88 files in the
  boundary check (74 before). No pinned count in an existing test changed. All game tests run in
  about 0.4 s, so none has an explicit timeout.
- CI and Nightly runs for this branch do not exist yet. A document cannot name a run of its own
  commit; the pull request body will name them, and nothing here claims that CI or the full tier ran
  for this wave.
- `playGame` is exercised in the four formats of `FOUR_FORMATS` with the two agents. It is not shown
  for any game in which a choice is refused or an agent fails.

## Known gaps

- Nothing writes a `refused` or `failed` event, a `compromised` value other than `null`, or the
  `'oracle'` label yet. The types for them are already in `record.ts`.
- The observation's guarantees are those of the tests of `observe.ts` and `playGame`; the type
  checker alone does not enforce them.
- The boundary check sees only static `@battlelens/*` imports. A runtime `require` or a file read
  (for example of `fixtures/teams`) from `agents` is caught by review only.

## Consequences

- `docs/ARCHITECTURE.md`, `docs/INFORMATION_BOUNDARIES.md` and `docs/REPRODUCING.md` are updated in
  the same change.
- Wave 4 builds the re-ask loop and the compromised record on `choose`, with the rulings of point 9.
