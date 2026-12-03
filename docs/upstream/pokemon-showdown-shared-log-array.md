DRAFT, not filed

# Battle.toJSON() returns the live log array, so fromJSON(object) clones share it with the source

Package: `pokemon-showdown` 0.11.11 (npm).

## Summary

`Battle.toJSON()` puts the battle's own `log` array into the object it returns, without copying it.
`Battle.fromJSON()` given that object (not a string) adopts the same array. The source battle and every
battle restored from the object therefore share one `log`, and stepping any one of them appends to the
others' logs. Restoring from a fresh JSON string does not have the problem.

## Steps to reproduce

Save as `repro.js` and run it with Node, with `pokemon-showdown` 0.11.11 installed:

```js
const { Battle, Teams } = require('pokemon-showdown');
const t = () => Teams.pack(Teams.generate('gen9randombattle', { seed: [1, 2, 3, 4] }));
const a = new Battle({ formatid: 'gen9randombattle', seed: [1, 2, 3, 4], p1: { team: t() }, p2: { team: t() } });
const json = a.toJSON();                 // json.log === a.log
const b = Battle.fromJSON(json);         // b.log === json.log === a.log
const before = a.log.length;
b.makeChoices('move 1', 'move 1');       // advancing the COPY...
console.log('same array:', a.log === b.log, '| original log grew from', before, 'to', a.log.length); // ...appends to the ORIGINAL's log
```

## Expected behaviour

The restored battle owns its own `log`. Stepping `b` leaves `a.log` unchanged, so the script prints
`same array: false` and an unchanged length.

## Actual behaviour

Observed on Windows, Node 22.20.0, pokemon-showdown 0.11.11:

```
same array: true | original log grew from 22 to 38
```

The same line was captured earlier on Linux, Node 22.23.5, by running the same script from a clean
checkout of the project's experiment bundle (`same array: true | original log grew from 22 to 38`).
In a longer experiment on the same version, the source battle, the parsed object and every clone shared
one array. A second clone restored from the same parsed object started at turn 2 but already held
`|turn|3` in its log, and the shared log eventually passed the simulator's "Infinite loop" guard
(it threw for about the 70th clone of one object in that experiment).

## Why it matters to a caller

Copying a battle with `Battle.fromJSON(battle.toJSON())` looks like a deep copy, and is the natural way
to branch a battle for search or analysis. It is not: the copy and the original corrupt each other's
logs, and a caller that parses a snapshot once and restores many clones from the one object gets clones
that all write to one array. Nothing fails at the point of the copy, so the fault shows up later as a
wrong log or the "Infinite loop" error.

## Suggested fix, and the workaround used here

A possible fix is for `toJSON()` to return a copy of the log (for example `this.log.slice()`), or for
`fromJSON()` to copy the array it is given. If sharing is intended, a note in the documentation of both
methods would help callers. The maintainers will know which is right.

The workaround is to restore only from a JSON string, never from a parsed object: take
`JSON.stringify(battle.toJSON())` once and call `Battle.fromJSON(text)` for each clone, so every clone
gets its own parsed data. The project's wrapper offers a snapshot as a string only and refuses a parsed
object. In the experiment above, 200 clones each restored from a fresh `JSON.parse` of the text were
identical after one step, and `structuredClone` of the parsed object per clone was also safe.

## What was tested

- Windows, Node 22.20.0, pokemon-showdown 0.11.11: the script above prints the line quoted.
- Linux, Node 22.23.5, pokemon-showdown 0.11.11: the same line, from the earlier captured run.
- Not tested: other versions of `pokemon-showdown`, other formats than `gen9randombattle` in this
  minimal script, macOS, and other Node versions.
