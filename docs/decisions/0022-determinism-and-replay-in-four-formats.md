# 0022. Determinism and replay in four formats

Date: 2026-12-04. Status: accepted.

## Context

The fifth wave of the Stage 1 implementation plan (tasks S1-17 and S1-18) builds `replayGame` and shows, in
the four formats of `docs/STAGE1_SPEC.md` section 7 (test 5), that games are deterministic and that
every record replays. This record says what the wave built, what it decided where spec section 6.9
left the choice to the builder, what the samples measured, and what is still open.

## Decision

1. **`replayGame(record): string[]`** (`packages/arena/src/replay.ts`). It creates the battle from
   the record's format, seed and packed teams, submits every event again with `choose`, and returns
   the list of differences; an empty list means the record replays. It is exported from the package
   index. `isInstance` and `messageOf` are exported from `game.ts` for it, not from `index.ts`.
2. **How an event's outcome is compared.** An accepted event is one where `choose` returns. A
   refused event is one where `choose` throws `IllegalChoiceError` with an equal `reason`. A failed
   event is any other throw whose message equals what `messageOf` derives; `playGame` uses the same
   function, so the two cannot drift. A refused event's choice text is `actionToChoice(action)`, so
   `choiceToAction` round-trips it.
3. **Replay stops at the first event that ends differently** and reports that one problem. A choice
   text that `choiceToAction` rejects is also one problem, and replay stops. Errors from `create`,
   `statusOf` and `logOf` propagate: the replay could not run, which is not a difference. So does
   the error of `getFormat` (point 11).
4. **After the events,** `logHash`, `ended`, `winner` and `turns` are compared and every difference
   is reported. The expected result is built as `playGame` builds it: for a compromised record it is
   `{ ended: false, winner: null, turns }`.
5. **Two structural checks** (spec 6.9, the last-event rule) run before the replay, and their
   problems are reported with the rest.
   - A `choice-refused` record must end with a `refused` event by `compromised.side`.
   - A `failed` event may only be the last event, and only in a `simulator-error` record.
   - There is no rule for the four reasons that submit nothing (`agent-unlisted-action`,
     `agent-error`, `calculator-error`, `stream-rewritten`): a game can legitimately end on a
     refused event when a flagged refusal's re-ask gets an unlisted answer. There is no rule that a
     `simulator-error` record has a `failed` event: the arena's own guard can compromise a game
     before any submission.
6. **A record compromised by a failed final read** (decision 0021 point 6, the turn-0 and
   empty-log fallbacks) can only arise from a faulty adapter. Replayed on the real simulator it
   shows a log-hash or turn difference. It is not special-cased and not tested.
7. **What replay does not check.** It compares the record's own `logHash`. It checks nothing about
   `provenance`, `agents`, `pair` or `label`; spec 6.9 names only the events, log hash, winner,
   `ended` and turns. It does check two more shapes (decision 0027): a refused event that is not
   last is followed by an event of its own side, and a choice is not refused twice before its side
   has a choice accepted. A removed refusal leaves no trace in the log and still replays with no
   difference; that is a limit of replay.
8. **The pinned-hash test reads `PINNED[format]` for each of `FOUR_FORMATS`.** An empty entry fails.
   Iterating the keys of `PINNED` would have run zero tests if it were empty.
9. **A record equals its JSON round trip, and the round trip replays** (review focus 2 of the
   plan). This is tested in `packages/arena/test/replay.test.ts`.
10. **Stacked branches.** `stage1/replay` is stacked on `stage1/failures`, as in waves 1 to 4
    (pull requests 11 to 16 are open).
11. **The format is checked first.** `replayGame` calls `getFormat(record.format)` before `create`,
    as `playGame` does. An unregistered format throws and the error propagates like those of
    `create`, because `create` only checks that the simulator knows the format.
12. **An outcome that is none of the three.** A recorded outcome other than exactly `accepted`,
    `refused` or `failed` is one problem, and replay stops. Records read from disk are untrusted.
13. **The record's `compromised` must agree with whether the battle ended.** A record that is not
    compromised, whose replayed battle has not ended, is a problem; so is a compromised record whose
    replayed battle has ended. `playGame` writes neither. These are reported with the other
    after-the-events differences of point 4.

## What was measured

`packages/arena/test/determinism.test.ts` has ten tests. For each of `gen9randombattle`,
`gen7randombattle`, `gen9ou` and `gen9nationaldexag`: the same games played twice give equal
records, each record replays to `[]` and is not compromised; and game 0 has a pinned log hash. Then
one test counts the gimmicks, and one hand-built game uses Ultra Burst.

- **Sample sizes.** 5 games per format in the smoke tier, 50 in the full tier. No game in either
  tier was compromised.
- **Pinned log hashes** of game 0 per format. They were produced on Windows. Linux confirmation is
  pending CI; this record does not claim it.

  | Format | Log hash |
  | --- | --- |
  | `gen9randombattle` | `0db88817149d0e20f08e95f90b05b60ccd7fa58309f4fd1ac83fe8357c29cd54` |
  | `gen7randombattle` | `18bcfaba78783b17d499b657943afafab163b01699364f02fcf636a946119260` |
  | `gen9ou` | `dbd69cadef00dfba0a333f4729edcbdeaf93d210c3c772bb4e6ba5bd7201400c` |
  | `gen9nationaldexag` | `7e47bda943b378fd0219f325d53f0d9b57b5c277e8981a166e0cfab22d0984bd` |

- **Accepted events and gimmick uses, smoke tier (5 games), by format.** Mega, Z-Move, Ultra Burst
  and Terastallize are counted as accepted events ending in that modifier.

  | Format | Accepted | Mega | Z-Move | Ultra | Tera |
  | --- | --- | --- | --- | --- | --- |
  | `gen9randombattle` | 303 | 0 | 0 | 0 | 10 |
  | `gen7randombattle` | 569 | 3 | 5 | 0 | 0 |
  | `gen9ou` | 358 | 0 | 0 | 0 | 10 |
  | `gen9nationaldexag` | 495 | 7 | 5 | 0 | 10 |

- **Full tier (50 games).**

  | Format | Accepted | Mega | Z-Move | Ultra | Tera |
  | --- | --- | --- | --- | --- | --- |
  | `gen9randombattle` | 3675 | 0 | 0 | 0 | 100 |
  | `gen7randombattle` | 4414 | 25 | 19 | 0 | 0 |
  | `gen9ou` | 3833 | 0 | 0 | 0 | 100 |
  | `gen9nationaldexag` | 5105 | 85 | 43 | 0 | 95 |

- **Ultra Burst** is 0 in every random sample. It is used and replays in the named game of the test
  (Necrozma-Dusk-Mane with the Ultra Burst fixture against Blissey, in `gen7randombattle`), which
  covers spec 7 test 6.
- **Refused events.** Only one full-tier record, in `gen7randombattle`, holds refused events: 8 of
  them. It is not compromised and replays to `[]`; these are ordinary refusals with the bounded
  re-ask of decision 0021. There is no refused or failed event in any other sample.
- **Wall times** (Windows, per case). Smoke tier: at most about 1.4 s. Full tier: the four
  twice-equal-and-replay cases took 5.1 to 7.6 s, and the gimmick test 10.6 to 13.4 s over two
  runs. The timeouts are 25,000 ms and 40,000 ms, about three times the slowest case. The gimmick
  test plays its sample again rather than reusing the records of the first test.
- **Measured with `npm run repro` on Windows at `c1ef15d`:** `repro: OK, 4 steps passed`, 45 test
  files and 891 tests (43 and 859 at the end of wave 4), 88 preserved files, 95 files in the
  boundary check (92 before).
- **Nightly schedule** (open since decision 0017 point 4). `nightly.yml` has been on `main` since
  the merge `ed63e17` (05:41 UTC on 2026-12-03), with cron `17 7 * * *`; the workflow is active and
  `main` is the default branch. As of 2026-12-04 02:36 UTC,
  `gh run list --workflow nightly.yml --event schedule` shows no run at all. The 07:17 UTC slot of 2026-12-03 passed with the file on `main` and
  produced no run; the 2026-12-04 slot has not yet come. No cause is established. The pull request
  body states the position when the branch is pushed.

## Points of earlier records that this record adds to or replaces

- Decision 0021 states no replay behaviour, so nothing of it is replaced. This record adds to it:
  point 6 (fallbacks when the final reads fail) is now known to show as a log-hash or turn
  difference on replay (point 6 above), and the ordinary refusals with a bounded re-ask now appear
  in a real full-tier record that replays.
- The Nightly schedule item of decision 0017 point 4 and of 0021 stays open; the status above
  replaces the one in 0021 ("as of 2026-12-04 01:33 UTC").

## What this does and does not show

- In each of the four formats, a seeded sample of 5 (smoke) or 50 (full) games played twice gives
  equal records and every record replays. That is a sample, not a proof for every game.
- The hashes are pinned for game 0 per format, on Windows. They are the evidence that a run is the
  same across systems only once CI on Linux has passed them.
- Replay is tested on real simulator behaviour for played, refused and `agent-unlisted-action`
  records and for a reproducing `failed` event built from a real "already chosen" `SimulatorError`
  (`packages/arena/test/replay.test.ts`). Reported differences are tested for winner, log hash,
  turns, `ended`, a dropped last event, refused and accepted swapped both ways, a refusal's reason,
  a failed event's changed message and a non-choice text, and the structural checks have a case
  each for `choice-refused` without a refused last event, for a refused last event of the other
  side, for a failed event not in a `simulator-error` record and for a failed event that is not the
  last (reported by the structural check alone). Also tested: a non-compromised record whose
  replayed battle has not ended, a compromised one whose battle has ended, an outcome that is none
  of the three, and an unregistered format that throws.

## Known gaps

- A record compromised by a failed final read is not tested (point 6).
- Ultra Burst is shown in one hand-built game only; no random sample used it.
- Hashes were not confirmed on Linux when this was written. CI run 47256852892 at commit `b9b068d`
  (ubuntu) confirmed them.
- The `'oracle'` label is still not written.

## Consequences

- `docs/ARCHITECTURE.md`, `docs/INFORMATION_BOUNDARIES.md` and `docs/REPRODUCING.md` are updated in
  the same change.
- Later waves can call `replayGame` on any record, including a compromised one, and treat a
  non-empty list as a record that does not reproduce. They must not read an empty list as a check
  of `provenance`, `agents`, `pair` or `label`.
