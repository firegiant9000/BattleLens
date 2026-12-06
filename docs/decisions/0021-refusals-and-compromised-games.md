# 0021. Refusals and compromised games

Date: 2026-12-04. Status: accepted.

## Context

The fourth wave of `docs/STAGE1_PLAN.md` (tasks S1-13 to S1-16) makes `playGame` (decision 0020)
handle a game in which something goes wrong: the simulator refuses a choice, an agent answers badly
or throws, or the simulator or the stream fails. This record says what the wave built, what it
decided where `docs/STAGE1_SPEC.md` sections 6.3 and 6.6 left the choice to the builder, what is
tested only by replacing adapter functions, and what is still open.

## Decision

1. **The refusal rule** (spec 6.6, `packages/arena/src/game.ts`). When `choose` throws
   `IllegalChoiceError`, the `refused` event is recorded first. Then:
   - If the action was not listed with `possiblyIllegal: true` in the list the agent was given, the
     game is compromised with `choice-refused`.
   - If it was flagged, the arena reads the legal actions again. If any action refused for that
     side at this decision point (the latest or an earlier one) is on that list, the game is
     compromised with `choice-refused`. So a refused action can never be listed again at that
     decision point, and since the set of possible actions is finite, the loop ends. (An earlier
     text said the re-asks are bounded by the size of the first list; that is not the bound.)
   - Otherwise that side alone is asked again. Its observation has `refused: { action, reason }`
     (the action without its flag), its updated request and list, and an empty `newLines`; the
     refusal puts nothing into the side's stream. The other side is not asked again. p1 is settled
     before p2 is submitted, and a re-asked answer goes through the same checks as the first one.
2. **The arena's own copy of each list.** Before the agent decides, the arena keeps a JSON copy of
   the legal actions it handed over. An agent that empties or rewrites its observation cannot
   change how its answer or its refusal is judged. `packages/arena/test/plain-data.test.ts` shows
   that every observation in the four formats is plain data with the six fields. Its test that an
   agent which wrecks its observation leaves the record unchanged is one game (game 0) in
   `gen9randombattle`. `refusals.test.ts` has an agent that strips the flags and empties its list
   and still gets the ordinary re-ask, which shows that a refusal is judged on the arena's copy.
3. **A strict answer check, not `sameAction`.** An answer is accepted only if, after a JSON copy,
   it is an object with exactly the fields of a listed action (`kind`, `slot`, and `modifier` for a
   move that has one) and equal values. A `default` action has `kind` only, with no slot.
   `possiblyIllegal` is allowed only as `true`. The answer is its JSON copy (spec 6.3), so an
   agent's own `toJSON` or getters decide what is submitted, and the record matches it. A throwing
   `toJSON` is recorded as `agent-unlisted-action`. This is `isExactly` in `game.ts`. `sameAction` in
   `record.ts` is unchanged and looser: it compares kind, slot and modifier, ignores a switch's
   modifier, and ignores slot for `default`. The loop still uses `sameAction` to find the
   refused action in a list, and `isExactly` for what an agent answers.
4. **The six reasons, as built.** `Compromise` carries a reason, a side or `null`, a message and a
   detail.
   - `agent-unlisted-action`: the answer does not survive the JSON copy, is not an object, or
     matches no listed action exactly. `detail` is the JSON text of the answer, or `null` when it
     has none (undefined, a function, a cycle, a BigInt). `NaN` becomes the text `null`. Nothing is
     submitted.
   - `calculator-error`: the agent throws an `AdapterError`. `detail` is its `reason`.
   - `agent-error`: the agent throws anything else. A thrown value with no string form is reported
     with a fixed message, so reading the message cannot throw. Every `instanceof` on a caught
     value goes through `isInstance`, which returns false when the check itself throws (a revoked
     Proxy), so a value that cannot be classified is an `agent-error` here and a `simulator-error`
     below, and does not escape `playGame`.
   - `choice-refused`: the two branches of point 1. The `refused` event is recorded.
   - `simulator-error`: `choose` throws anything but `IllegalChoiceError` (the event `failed` is
     recorded with the message), or `legalActions`, `requestOf`, `playerLogOf`, `statusOf` or
     `logOf` throws, or the arena's own check finds that the battle has not ended and neither side
     has a legal action (side `null`). The `detail` is `null` unless the adapter throws an
     `AdapterError`, whose `reason` it then is; a `SimulatorError` is not one.
   - `stream-rewritten`: `playerObservation` throws `StreamRewrittenError`, which now carries a
     side, because lines already handed to that side have changed or gone.
5. **A compromised record.** The `result` is `{ ended: false, winner: null, turns }`, `logHash` is
   that of the log as the battle stands, no event follows the fault, and no agent is called after
   it. `playGame` throws before the battle exists: the format lookup, `create` and an agent's
   `start` (configuration errors, spec 6.5 step 1). Once the battle exists, no simulator, adapter or
   agent fault leaves it, with one exception: an agent's `start` runs after `create`, and a throw
   from `start` propagates with no record. Building the record is not guarded: a caller-supplied seed, teams,
   provenance or agent info that is not JSON data (`jsonCopy`, `recordAgent` reading `agent.info`)
   still throws then, as a configuration error.
6. **Fallbacks when the final reads fail.** The record's `result` and `logHash` need a last
   `statusOf` and `logOf`. If `statusOf` throws there, the turn is that of the last status read in
   the loop, or 0 if none was ever read. If `logOf` throws, `logHash` is the hash of an empty log.
   Both are reachable only when that read itself failed, and the record is then always compromised
   (the read's error is recorded if nothing else was).
7. **Three reasons are tested only with replaced adapter functions.** `choice-refused`,
   `simulator-error` and `stream-rewritten` are tested in
   `packages/arena/test/compromised-adapter.test.ts` by replacing adapter functions with `vi.mock`,
   because no test drives a real position to them through the arena. `stream-rewritten` has a
   known real mechanism that is not exercised: a delayed move such as Future Sight that misses in a
   turn where nothing else moved rewrites an earlier `|move|` line (the `playerLogOf` comment in
   `sim-adapter`). `agent-unlisted-action`, `calculator-error` and
   `agent-error` are tested with real games (`compromised.test.ts`). The ordinary refusal and its
   re-ask are tested with real Arena Trap and Imprison positions (`refusals.test.ts`). So the code
   that handles the three reasons is shown to run, but not that a real battle produces them.

## Points of decision 0020 that this record replaces

- Point 6, "an error there propagates", and "It throws if the battle has not ended and no side has
  a legal action": now only the format lookup, `create` and `start` propagate. The other case is a
  `simulator-error` record.
- Point 8, "Any error from `choose` or from an agent propagates out of `playGame` now" and "nothing
  writes" the `refused` and `failed` events: they are written now (points 1 and 4).
- Point 6 also says the record has `compromised: null`: it is now `null` only for a game that was
  not compromised.
- Point 9: the dropped-modifier ruling holds for an action that is not flagged, and does not hold
  for a flagged one (see Known gaps). Its "that side is never asked again" holds for a flagged
  action only when the list still has it (`choice-refused` without a re-ask); if the list changed,
  the side is asked again and the game ends as `simulator-error`.
- Its Known gaps that nothing writes `refused`, `failed` or a `compromised` value other than `null`
  are no longer true. The `'oracle'` label is still not written.
- What it says `playGame` is "for a game in which nothing goes wrong" and that `playGame` is "not
  shown for any game in which a choice is refused or an agent fails": replaced by points 1 to 7.

## What this does and does not show

- Measured with `npm run repro` on Windows at `0dd563f`: `repro: OK, 4 steps passed`, 43 test
  files and 859 tests (39 and 794 at the start of the wave), 88 preserved files and 92 files in
  the boundary check (88 before). Measured locally on 2026-12-04, the full tier of
  `plain-data.test.ts` passes 5 of 5 in 6.3 s, the slowest format (`gen9ou`) taking 1.8 s, with a
  timeout of 10,000 ms.
- The Nightly schedule is still open. As of 2026-12-04 01:33 UTC, `nightly.yml` had no run with the
  `schedule` event, though its cron line (`17 7 * * *`) has been on `main` since `ed63e17`. The
  07:17 UTC slot of that day had not passed. No cause is established, and the outcome is left open
  here.
- On 2026-12-03 a push of `stage1/agents-loop` started no CI run, though `ci.yml` has `on: push`;
  CI was dispatched by hand. Whether it recurs is checked when this branch is pushed. A document
  cannot name a run of its own commit, so the pull request body names the CI and Nightly runs.
- The refusal rule is shown in real games only for ordinary refusals. No claim is made that a real
  position reaches a refused flagged action that stays listed. The flagged dropped-modifier path
  is not tested through the arena.

## Known gaps

- **A dropped modifier from a flagged action.** `choose` throws `IllegalChoiceError` but has
  already recorded the plain move. A dropped modifier updates no request, so the list read after
  the refusal usually still has the same flagged move and modifier; the still-listed check then
  gives `choice-refused` without a re-ask, which is the outcome spec 6.6 wants. Only if that list
  did change and the action is gone is the side asked again, and the second `choose` throws a
  `SimulatorError` ("already chosen"), recorded as `simulator-error`. The adapter offers no signal
  that is not message text, and the wave 2 ruling forbids matching message text. An unflagged
  dropped modifier is `choice-refused` directly. Neither flagged path is tested through the
  arena, and no real position is known to reach the second.
- Any error inside a guarded adapter call, including an arena bug there, is recorded as
  `simulator-error`; the message is kept, and the cause is not separated.
- No test drives a real position to `choice-refused`, `simulator-error` or `stream-rewritten`
  through the arena. `stream-rewritten` has a known real mechanism that is not exercised: the
  `playerLogOf` comment in `sim-adapter` says a delayed move such as Future Sight that misses in a
  turn where nothing else moved rewrites an earlier `|move|` line.
- The `'oracle'` label is still not written.

## Consequences

- `docs/ARCHITECTURE.md`, `docs/INFORMATION_BOUNDARIES.md` and `docs/REPRODUCING.md` are updated in
  the same change.
- Later waves can rely on a record that is always returned once the battle exists (an agent's
  `start`, which runs after `create`, is the exception: a throw from it gives no record), with
  `compromised` set when the game did not end by itself, and must not treat the dropped-modifier
  case as settled.
