// Experiment 1: National Dex AG mechanics, custom rules, legality, Mega + Z + Tera in one battle
const {Dex, Teams, TeamValidator, Battle} = require('pokemon-showdown');

const out = (...a) => console.log(...a);
const FMT = 'gen9nationaldexag';
out('format exists:', Dex.formats.get(FMT).exists, '| name:', Dex.formats.get(FMT).name);

const myTeam = Teams.import(`
Dragonite @ Flyinium Z
Ability: Multiscale
Tera Type: Flying
EVs: 252 Atk / 4 SpD / 252 Spe
Adamant Nature
- Dragon Dance
- Earthquake
- Fly
- Extreme Speed

Skarmory @ Rocky Helmet
Ability: Sturdy
Tera Type: Flying
EVs: 252 HP / 252 Def / 4 SpD
Impish Nature
- Spikes
- Roost
- Body Press
- Whirlwind

Pinsir @ Pinsirite
Ability: Moxie
Tera Type: Flying
EVs: 252 Atk / 4 SpD / 252 Spe
Jolly Nature
- Return
- Quick Attack
- Swords Dance
- Close Combat

Tornadus-Therian @ Heavy-Duty Boots
Ability: Regenerator
Tera Type: Flying
EVs: 252 SpA / 4 SpD / 252 Spe
Timid Nature
- Hurricane
- Defog
- U-turn
- Knock Off
`);

const oppTeam = Teams.import(`
Ogerpon-Hearthflame @ Hearthflame Mask
Ability: Mold Breaker
Tera Type: Fire
EVs: 252 Atk / 4 SpD / 252 Spe
Jolly Nature
- Ivy Cudgel
- Swords Dance
- Rock Tomb
- Horn Leech

Metagross @ Metagrossite
Ability: Clear Body
Tera Type: Steel
EVs: 252 Atk / 4 SpD / 252 Spe
Jolly Nature
- Meteor Mash
- Zen Headbutt
- Earthquake
- Ice Punch

Magearna @ Leftovers
Ability: Soul-Heart
Tera Type: Fairy
EVs: 252 HP / 252 SpA / 4 SpD
Modest Nature
- Shift Gear
- Ice Beam
- Thunderbolt
- Dazzling Gleam

Heatran @ Leftovers
Ability: Flash Fire
Tera Type: Fire
EVs: 252 HP / 4 SpA / 252 SpD
Calm Nature
- Stealth Rock
- Magma Storm
- Earth Power
- Taunt
`);

// 1a. Stock validator
for (const [name, team] of [['mine', myTeam], ['opp', oppTeam]]) {
  const problems = TeamValidator.get(FMT).validateTeam(JSON.parse(JSON.stringify(team)));
  out(`validate ${name} in ${FMT}:`, problems || 'LEGAL');
}

// 1b. Custom rules via the @@@ syntax: monotype forcing, bans
for (const custom of [
  `${FMT}@@@Force Monotype = Flying`,
  `${FMT}@@@-Magearna, -Metagross-Mega`,
  `${FMT}@@@Terastal Clause`,
]) {
  try {
    const v = TeamValidator.get(custom);
    const c1 = JSON.parse(JSON.stringify(myTeam)), c2 = JSON.parse(JSON.stringify(oppTeam)); out(`custom "${custom}" -> mine:`, v.validateTeam(c1) || 'LEGAL', '| opp:', (v.validateTeam(c2) || ['LEGAL']).slice(0, 2));
  } catch (e) { out(`custom "${custom}" threw:`, e.message); }
}

// 1c. Tournament-specific checks that have no stock rule: BST cap with Mega exemption, tera-type restriction
function customCheck(team, {bstCap, monotype, wildcards}) {
  const problems = []; let offType = 0;
  for (const set of team) {
    const sp = Dex.species.get(set.species);
    if (sp.bst > bstCap) problems.push(`${sp.name} BST ${sp.bst} > ${bstCap}`);
    if (!sp.types.includes(monotype)) offType++;
    if (set.teraType && set.teraType !== monotype && !sp.requiredTeraType) problems.push(`${sp.name} Tera ${set.teraType} not ${monotype}`);
  }
  if (offType > wildcards) problems.push(`${offType} off-type Pokemon (max ${wildcards})`);
  return problems;
}
out('custom BST/monotype check (mine):', customCheck(myTeam, {bstCap: 600, monotype: 'Flying', wildcards: 1}));
out('BST lookups:', ['Dragonite', 'Magearna', 'Metagross', 'Metagross-Mega', 'Ogerpon-Hearthflame', 'Heatran'].map(n => `${n}=${Dex.species.get(n).bst}`).join(', '));
out('Ogerpon-Hearthflame requiredTeraType:', Dex.forFormat(FMT).species.get('Ogerpon-Hearthflame').requiredTeraType);

// 1d. Mega + Z-Move + Tera all in one battle
const battle = new Battle({formatid: FMT, seed: [1, 2, 3, 4]});
battle.setPlayer('p1', {name: 'Me', team: myTeam});
battle.setPlayer('p2', {name: 'Opp', team: oppTeam});
battle.makeChoices('team 1234', 'team 1234');
const req = () => battle.p1.activeRequest;
const a = req().active[0];
out('T1 request flags p1 Dragonite:', {canZMove: !!a.canZMove, canTerastallize: a.canTerastallize, canMegaEvo: !!a.canMegaEvo});
out('  zmove options:', a.canZMove && a.canZMove.map(z => z && z.move));
const a2 = battle.p2.activeRequest.active[0];
out('T1 request flags p2 Ogerpon:', {canTerastallize: a2.canTerastallize});
const turn = (c1, c2) => {
  for (const [sid, c] of [['p1', c1], ['p2', c2]]) {
    if (battle[sid].activeRequest.wait) continue; // forced-switch turns: only one side acts
    if (!battle.choose(sid, c)) { out(`  REJECTED ${sid} "${c}":`, battle[sid].choice.error); throw new Error('bad choice'); }
  }
  if (battle.allChoicesDone()) battle.commitChoices();
};
// T1: Dragonite uses its Z-move (Fly -> Supersonic Skystrike); Ogerpon Terastallizes + Swords Dance
turn('move fly zmove', 'move swordsdance terastallize');
out('after T1: opp active', battle.p2.active[0].species.name, 'terastallized=', battle.p2.active[0].terastallized, 'hp', battle.p2.active[0].hp + '/' + battle.p2.active[0].maxhp, '| p1 request type:', Object.keys(battle.p1.activeRequest).join(','));
// continue: bring in Pinsir and Mega Evolve it; opponent brings Metagross and Mega Evolves it
const live = () => ({p1: battle.p1.active[0].species.name, p2: battle.p2.active[0].species.name});
if (battle.p2.activeRequest.forceSwitch) turn('pass', 'switch 2'); // if Ogerpon fainted to the Z-move
out('  actives:', live());
turn('switch 3', battle.p2.active[0].species.name.startsWith('Metagross') ? 'move meteormash mega' : 'switch 2');
out('  actives:', live(), '| Pinsir canMegaEvo:', !!battle.p1.activeRequest.active?.[0].canMegaEvo, '| Pinsir canTerastallize:', battle.p1.activeRequest.active?.[0].canTerastallize);
if (!battle.p1.activeRequest.forceSwitch && !battle.ended) turn('move return mega', battle.p2.activeRequest.active[0].canMegaEvo ? 'move meteormash mega' : 'move 1');
const log = battle.log.filter(l => /\|-zpower|\|-terastallize|\|-mega\||\|detailschange/.test(l));
out('gimmick lines in protocol log:'); log.forEach(l => out('   ', l));
out('battle turn now:', battle.turn, '| ended:', battle.ended);
