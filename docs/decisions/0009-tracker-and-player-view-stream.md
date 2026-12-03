# 0009. The tracker, the player-view stream and the tracker acceptance test

Date: 2026-12-02. Status: accepted.

## Context

S0-10 asks for `tracker`, a wrapper of `@pkmn/client`, and for a port of round-2 Experiment H's seven
checks with the criterion "100% on all seven; zero handler errors". Section 7 of the handoff says the
tracker receives only a player-view protocol stream. The handoff leaves open how that stream leaves
`sim-adapter`, what the tracker's interface is, what a handler error is, and how the port differs from
the experiment now that its max-damage driver may be replaced by seeded random play.

## Decision

1. **The stream is a read of the stored log.** `playerLogOf(battle, side)` in `sim-adapter` returns the
   protocol lines the simulator has addressed to that side so far. The simulator's log holds, after
   each `|split|pN` marker, a private and a public version of a line; the function gives the owner the
   private one and the other side the public one. The division is done by the simulator's own
   `extractChannelMessages`, the function its battle stream uses to give each player their lines. The
   package's entry point does not export it, so the adapter imports it from
   `pokemon-showdown/dist/sim/battle.js`; this is the adapter's one import from inside the package.
   - It runs no simulator code that changes the battle. Round 2 received the lines through a `send`
     callback and `sendUpdates()`, which moves the simulator's sent-log position. Reading the log
     instead keeps to the rule that adapter read functions read stored state only (decisions 0006,
     0007), and it works on a battle restored from a snapshot.
   - Requests are not in the log. `requestOf` already gives a side its own request; the tracker is
     not given it, as in round 2.
   - A caller that feeds a tracker step by step calls it at each decision point and feeds the lines
     past those already fed. The earlier lines are normally a prefix of the later ones, but the
     simulator does not guarantee it: it adds `[miss]` or `[still]` to the last `|move|` line it wrote
     and keeps pointing at that line across turns, so a delayed move that misses in a turn in which
     nothing else moved changes a line of an earlier turn. A real client keeps the line as first
     sent. The adapter does not reset the simulator's pointer, because that would make its log differ
     from the simulator's own. The acceptance test's driver checks on every feed that the lines
     already fed are unchanged and reports a change as an error; none occurs in the sample.
2. **The tracker takes strings and returns plain data.** `createTracker()`, `feed(tracker, lines)` and
   `viewOf(tracker)`. The handle is opaque, like `SimBattle`. A view (`TrackedBattle`) holds the turn,
   the weather, and for each side its active Pokémon (species, HP as the stream gave it, fainted,
   status, stat stages, moves shown) and its side conditions. No `@pkmn/*` type or object leaves the
   package, so `testkit` compares a view with `truthOf` without importing the client.
   - The tracker has no side parameter. Which side's HP is exact is a property of the stream it was
     fed, not of the tracker.
   - Weather is reported as the protocol's id (`sunnyday`, `desolateland`), which is also the
     simulator's. The client keeps a display name (`Sun`, `Harsh Sunshine`); the tracker converts it
     back and throws on a name it does not know.
   - A view holds only what the seven checks read. Round 2 also printed how much of the opposing team
     was still hidden at the end of a game (Pokémon never seen, moves, items, abilities). That was a
     measurement, not a check, and is not ported.
   - The view follows the client where the client is right and corrects it in three places. The
     client empties the active slot when a Pokémon faints, so `active` is `null` until the replacement
     is shown, and a view has no "fainted" field. The client lists a type-based Z-Move (Gigavolt
     Havoc) among a Pokémon's moves under its own name; the stream shows the Z-Move's type and not
     the move that was powered up, so the view leaves it out (a signature or status Z-Move is listed
     as its base move, which the client works out). The client files a pending Future Sight or Doom
     Desire under side conditions; the view leaves those out.
3. **A handler error is thrown, not counted.** Round 2 caught whatever the parser or the client threw
   on a line, added one to a counter and went on. `feed` throws `AdapterError('protocol-exception')`
   naming the line, and the tracker refuses further use. The game driver records the error in
   `errors` and abandons that game; the test asserts `errors` is empty. "Zero handler errors" is
   therefore the same assertion as for every other driver.
   - The client almost never throws. It drops text that is not a protocol line and a line whose type
     the protocol library does not know, and it reads a weather it has no name for as no weather.
     `feed` refuses all three, so that none can pass for "nothing happened". One type the simulator
     writes is unknown to the library: `|showteam|`, in formats with the Open Team Sheets rule. No
     Stage 0 format has that rule; a tracker fed such a battle fails on that line, by design, until
     the type is handled. What the client does with a line of a known type is its own: a line
     naming a Pokémon the stream never showed is applied to the active one, and an HP text it cannot
     read changes nothing. Those are caught, if at all, by the seven checks.
4. **The seven checks are a pure function.** `trackerMismatches(view, truth, own)` in `testkit`
   compares two plain values and returns the failed checks, so each check has unit tests that show it
   failing. Differences from the experiment, all stricter:
   - Weather ids must be equal. Round 2 accepted a prefix match on the client's display name, which
     would have failed for Desolate Land, Primordial Sea and Delta Stream had its games contained them.
   - Stat stages include accuracy and evasion.
   - Opposing HP must be within 1 point, not 1.01. The two fractions are compared in whole numbers,
     so a difference of exactly one point is not lost to rounding.
   - Whether a position is compared depends on the truth only (both sides have a live active
     Pokémon). If the tracker has no active Pokémon there, the checks that need it fail. Round 2
     skipped such a position.
   - Positions are compared at every decision point, including forced switches in the middle of a
     turn. Round 2 compared at move requests only.
   The exemption of the move check for a transformed Pokémon and for one under Mimic is kept. The
   truth's moves are its current move slots, which differ from its own moves only in those two cases.
5. **Seeded random play.** Both sides pick uniformly among their legal actions, as in the playouts of
   S0-06. Battle seeds (61000 + game) and Random Battle team seeds (90000 + 2·game and the next) are
   those of round 2. The tracker is fed p1's stream in even games and p2's in odd games (round 2 fed
   p1's only). Sizes are 60, 20 and 20 games in the full tier
   and 15, 10 and 10 in the smoke tier, whose games are the first of the full sample. The driver
   also counts, for each check, the compared positions at which the truth held something for the
   check to get wrong, and a test requires each count to be above zero over the sample.
6. **Illusion: the move check is made against the opposing team (the owner's ruling, 2026-12-02).**
   A stream names the Pokémon a move is used by. Under an Illusion that is not exposed it names the
   Pokémon that is imitated, and no tracker of that stream can know better. In Random Battle game 36
   the opposing Zoroark came in as Lokix, used Hyper Voice and switched out still disguised; the real
   Lokix then failed the move check at 5 of the 3,504 compared positions. The ruling: when the
   opposing team has a Pokémon whose own ability is Illusion, every move the tracker lists for the
   opposing active must be a move of some Pokémon on that team; without one the check is unchanged.
   `truthOf` reports each side's team and each Pokémon's base ability for this. The driver counts the
   positions compared this way, and the test prints the count.

## Consequences

- `sim-adapter` now depends on a file inside the simulator's `dist` folder. The version is pinned, the
  adapter's tests cover the function, and the test that loads the adapter in a plain Node process
  covers the import.
- Random play reaches positions the max-damage driver did not: longer games, forced switches, a
  type-based Z-Move, an unexposed Illusion. The number of decision points is therefore not comparable
  with `out_h.txt` (1,915 there).
- Measured on Windows at full size: 3,504 compared positions in Random Battle, 1,334 in OU and 1,764
  in National Dex AG, all seven checks at every one, no errors, 70,860 protocol lines fed. The move
  check was made against the team at 77 positions, all in one Random Battle game.
- A move the tracker lists is a move the stream attributed to that name. With an Illusion user on the
  other side it may belong to another Pokémon of that team, and anything built on the tracker has to
  allow for that.
- Not reached by the sample, and so untested: a move copied by Mimic stays in the client's list after
  the Pokémon switches out and loses it, while the move check exempts Mimic only while it is in
  effect. Gen 9 Random Battle sets and the fixture teams have no Mimic.
