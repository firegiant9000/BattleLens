// Minimal reproduction for a pokemon-showdown issue: State.serializeBattle / deserializeBattle share the `log` array.
const { Battle, Teams } = require('pokemon-showdown');
const t = () => Teams.pack(Teams.generate('gen9randombattle', { seed: [1, 2, 3, 4] }));
const a = new Battle({ formatid: 'gen9randombattle', seed: [1, 2, 3, 4], p1: { team: t() }, p2: { team: t() } });
const json = a.toJSON();                 // json.log === a.log
const b = Battle.fromJSON(json);         // b.log === json.log === a.log
const before = a.log.length;
b.makeChoices('move 1', 'move 1');       // advancing the COPY...
console.log('same array:', a.log === b.log, '| original log grew from', before, 'to', a.log.length); // ...appends to the ORIGINAL's log
