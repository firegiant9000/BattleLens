# 0013. A snapshot is a string, and nothing else is restored

Date: 2026-12-02. Status: accepted.

## Context

The handoff asks for a decision record on string-only snapshots. The rule itself has been in the code
since S0-06: `snapshot` returns a string and `restore` takes a string only (decision 0005, points 1
and 4). Decision 0005 describes the interface. This record gives the reason, which that one leaves
out.

## The defect behind the rule

In the pinned simulator (pokemon-showdown 0.11.11), `Battle.toJSON()` returns an object whose `log`
is the battle's own live array, not a copy. `Battle.fromJSON()` given that object adopts the array. So
a battle restored from a parsed object shares its log with the battle it was taken from, and with
every other battle restored from the same object. Stepping one of them appends lines to the log of
all of them.

Round 2 met this as Experiment B1 and wrote a reproduction, kept unchanged in
`docs/upstream/upstream_log_alias_repro.js` beside an issue draft that has not been filed. A log that
grows behind a caller's back is worse than a crash: the battle still runs, and everything read from
the log afterwards (damage, who moved, what a player saw) can belong to another battle.

`JSON.stringify` copies the array into text, and `fromJSON` given text builds a new one. A battle
restored from a string shares nothing with its source.

## Decision

1. `snapshot(battle)` returns `JSON.stringify(battle.toJSON())`, a string. The parsed object never
   leaves `sim-adapter`.
2. `restore(text)` throws `TypeError` for anything that is not a string, before the simulator is
   called. It never accepts a parsed object, also not as a convenience for tests.
3. The state of a battle crosses a package boundary only as a snapshot string. The battle handle
   that `create` and `restore` return is opaque in its type (decision 0005, point 1): no function
   outside the adapter takes it apart, and the type offers no `toJSON` or `fromJSON`. The handle
   itself does leave the adapter: `testkit` and `bench/` hold one while they play a game. At run time
   it is the simulator's own object, so a cast there would reach both functions. No program stops a
   cast; review does.
4. Snapshot text is compared as parsed data, never as text (decision 0005, point 6), and without the
   simulator's `|t:|` lines, which hold the wall-clock second.

## How it is kept true

- `packages/sim-adapter/test/adapter.test.ts` requires `restore` to refuse a parsed object.
- The B1 test in `packages/testkit/test/experiment-b.test.ts` steps a restored copy and requires the
  original's log to be unchanged.
- `scripts/check-boundaries.mjs` allows `pokemon-showdown` to be imported only in `sim-adapter`, so
  no other package can import `Battle` and call `fromJSON` on it.
- "Snapshots cross package boundaries as strings" is not a rule the boundary check can read from
  source text (decision 0011, point 8). The three points above cover every route except a cast of
  the handle, which is left to review.

## Consequences

- Every copy of a battle costs a `JSON.stringify` and a parse. The throughput benchmark measures
  both (decision 0010). Should that cost matter in Stage 1, the answer is a faster string path, not a
  shared object.
- If a later simulator version copies the log in `toJSON` or `fromJSON`, the rule stays: it costs
  little, and the B1 test would not show that the defect is gone, only that the adapter is unaffected.
