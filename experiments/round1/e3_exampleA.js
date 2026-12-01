// Experiment 3: Example A (Dragonite vs +1 Tera Fire Ogerpon-Hearthflame) with verified numbers
const {calculate, Generations, Pokemon, Move, Field} = require('@smogon/calc');
const {Battle, Teams} = require('pokemon-showdown');
const {State} = require('pokemon-showdown/dist/sim/state');
const {PRNG} = require('pokemon-showdown/dist/sim/prng');
const out = (...a) => console.log(...a);
const gen = Generations.get(9);

// ASSUMED SETS (the brief gives only: Multiscale, Earthquake, Dragon Dance; Ogerpon Tera Fire at +1)
const dnite = (o = {}) => new Pokemon(gen, 'Dragonite', {ability: 'Multiscale', nature: 'Adamant', evs: {atk: 252, spd: 4, spe: 252}, item: 'Heavy-Duty Boots', ...o});
const oger = (o = {}) => new Pokemon(gen, 'Ogerpon-Hearthflame', {ability: 'Embody Aspect (Hearthflame)', item: 'Hearthflame Mask', nature: 'Jolly', evs: {atk: 252, spd: 4, spe: 252}, teraType: 'Fire', ...o});
const line = r => { try { return r.desc(); } catch (e) { return `${r.attacker.name} ${r.move.name}: ${r.range().join('-')} (no damage)`; } };

out('--- 3a. @smogon/calc, Gen 9 data');
out('speeds: Dragonite', dnite().stats.spe, '| Dragonite +1', Math.floor(dnite().stats.spe * 1.5), '| Ogerpon-H (Jolly)', oger().stats.spe, '| Dragonite +1 then -1 (Rock Tomb):', dnite().stats.spe);
for (const mv of ['Ivy Cudgel', 'Rock Tomb', 'Horn Leech', 'Power Whip', 'Knock Off', 'Play Rough', 'Stone Edge']) {
  out(' ', line(calculate(gen, oger(), dnite(), new Move(gen, mv))));
}
out('  -- same attacks once Multiscale is broken (Dragonite at 99%):');
for (const mv of ['Ivy Cudgel', 'Rock Tomb']) {
  const d = dnite(); d.originalCurHP = d.maxHP() - 3;
  out(' ', line(calculate(gen, oger(), d, new Move(gen, mv))));
}
out('  -- Dragonite attacking:');
out(' ', line(calculate(gen, dnite(), oger(), new Move(gen, 'Earthquake'))));
out(' ', line(calculate(gen, dnite({boosts: {atk: 1}}), oger(), new Move(gen, 'Earthquake'))));
out(' ', line(calculate(gen, dnite(), oger(), new Move(gen, 'Extreme Speed'))));
out('  -- if Ogerpon has NOT yet Terastallized, its ability is Mold Breaker (ignores Multiscale):');
out(' ', line(calculate(gen, oger({ability: 'Mold Breaker', teraType: undefined}), dnite(), new Move(gen, 'Rock Tomb'))));

// --- 3b. Simulator payoff table: what happens over the next two turns for each plan vs each reply
out('\n--- 3b. Showdown simulator, 400 RNG samples per cell, National Dex AG');
const mk = s => Teams.import(s);
const myTeam = mk(`Dragonite @ Heavy-Duty Boots
Ability: Multiscale
Tera Type: Flying
EVs: 252 Atk / 4 SpD / 252 Spe
Adamant Nature
- Dragon Dance
- Earthquake
- Extreme Speed
- Roost

Skarmory @ Rocky Helmet
Ability: Sturdy
EVs: 252 HP / 252 Def / 4 SpD
Impish Nature
- Spikes
- Roost
- Body Press
- Whirlwind`);
const oppTeam = mk(`Ogerpon-Hearthflame @ Hearthflame Mask
Ability: Mold Breaker
Tera Type: Fire
EVs: 252 Atk / 4 SpD / 252 Spe
Jolly Nature
- Ivy Cudgel
- Swords Dance
- Rock Tomb
- Horn Leech

Heatran @ Leftovers
Ability: Flash Fire
EVs: 252 HP / 4 SpA / 252 SpD
Calm Nature
- Stealth Rock
- Magma Storm
- Earth Power
- Taunt`);
const b = new Battle({formatid: 'gen9nationaldexag', seed: [9, 9, 9, 9]});
b.setPlayer('p1', {name: 'Me', team: myTeam}); b.setPlayer('p2', {name: 'Opp', team: oppTeam});
b.makeChoices('team 12', 'team 12');
const o = b.p2.active[0];
b.actions.terastallize(o); o.setBoost({atk: 1}); b.makeRequest('move');
out('position: Dragonite', b.p1.active[0].hp + '/' + b.p1.active[0].maxhp, 'vs Ogerpon', o.species.name, 'tera', o.terastallized, 'atk+' + o.boosts.atk, 'ability', o.ability);
const snap = JSON.stringify(State.serializeBattle(b));

const myPlans = {'Dragon Dance -> Earthquake': ['move dragondance', 'move earthquake'], 'Earthquake -> Earthquake': ['move earthquake', 'move earthquake'], 'Earthquake -> Extreme Speed': ['move earthquake', 'move extremespeed']};
const oppPlans = {'Ivy Cudgel x2': ['move ivycudgel', 'move ivycudgel'], 'Rock Tomb -> Ivy Cudgel': ['move rocktomb', 'move ivycudgel'], 'Rock Tomb x2': ['move rocktomb', 'move rocktomb'], 'Swords Dance -> Ivy Cudgel': ['move swordsdance', 'move ivycudgel']};
const S = 400; const t0 = Date.now(); let sims = 0;
for (const [mn, mp] of Object.entries(myPlans)) {
  for (const [on, op] of Object.entries(oppPlans)) {
    let dKO = 0, oKO = 0, dmgDealt = 0, dHpLeft = 0;
    for (let s = 0; s < S; s++) {
      const c = State.deserializeBattle(JSON.parse(snap)); c.prng = new PRNG([s, s * 3 + 1, s * 5 + 2, s * 7 + 3]); sims++;
      const D = c.p1.pokemon.find(p => p.species.name === 'Dragonite'), O = c.p2.pokemon.find(p => p.species.baseSpecies === 'Ogerpon');
      for (let t = 0; t < 2; t++) {
        if (c.ended || D.fainted || O.fainted) break;
        c.makeChoices(mp[t], op[t]);
      }
      dKO += D.fainted ? 1 : 0; oKO += O.fainted ? 1 : 0; dmgDealt += 1 - O.hp / O.maxhp; dHpLeft += D.hp / D.maxhp;
    }
    out(`  me: ${mn.padEnd(28)} opp: ${on.padEnd(26)} -> Ogerpon KO'd ${(100 * oKO / S).toFixed(0).padStart(3)}% | Dragonite KO'd ${(100 * dKO / S).toFixed(0).padStart(3)}% | avg dmg to Ogerpon ${(100 * dmgDealt / S).toFixed(0).padStart(3)}% | avg Dragonite HP left ${(100 * dHpLeft / S).toFixed(0).padStart(3)}%`);
  }
}
out(`  (${sims} two-turn simulations in ${Date.now() - t0} ms)`);
