'use strict';
// Hand-written test teams. They are test fixtures, not recommended competitive teams.
const { Teams } = require('pokemon-showdown');

const OU_A = `
Great Tusk @ Booster Energy
Ability: Protosynthesis
Tera Type: Steel
EVs: 252 Atk / 4 Def / 252 Spe
Jolly Nature
- Headlong Rush
- Ice Spinner
- Rapid Spin
- Stealth Rock

Kingambit @ Leftovers
Ability: Supreme Overlord
Tera Type: Dark
EVs: 200 HP / 252 Atk / 56 Spe
Adamant Nature
- Swords Dance
- Sucker Punch
- Kowtow Cleave
- Iron Head

Dragapult @ Choice Specs
Ability: Infiltrator
Tera Type: Ghost
EVs: 4 Def / 252 SpA / 252 Spe
Timid Nature
- Shadow Ball
- Draco Meteor
- U-turn
- Flamethrower

Gholdengo @ Air Balloon
Ability: Good as Gold
Tera Type: Fairy
EVs: 252 HP / 4 SpA / 252 Spe
Timid Nature
- Make It Rain
- Shadow Ball
- Recover
- Nasty Plot

Zamazenta @ Heavy-Duty Boots
Ability: Dauntless Shield
Tera Type: Fire
EVs: 252 HP / 4 Def / 252 Spe
Jolly Nature
- Body Press
- Iron Defense
- Crunch
- Roar

Slowking-Galar @ Heavy-Duty Boots
Ability: Regenerator
Tera Type: Water
EVs: 252 HP / 4 Def / 252 SpD
Sassy Nature
IVs: 0 Atk / 0 Spe
- Future Sight
- Sludge Bomb
- Chilly Reception
- Thunder Wave
`;

const OU_B = `
Landorus-Therian @ Rocky Helmet
Ability: Intimidate
Tera Type: Water
EVs: 252 HP / 164 Def / 92 Spe
Impish Nature
- Stealth Rock
- Earthquake
- U-turn
- Taunt

Raging Bolt @ Booster Energy
Ability: Protosynthesis
Tera Type: Fairy
EVs: 252 HP / 252 SpA / 4 SpD
Modest Nature
IVs: 20 Atk
- Thunderclap
- Draco Meteor
- Calm Mind
- Thunderbolt

Iron Valiant @ Choice Scarf
Ability: Quark Drive
Tera Type: Fairy
EVs: 252 Atk / 4 SpD / 252 Spe
Jolly Nature
- Close Combat
- Spirit Break
- Knock Off
- Encore

Corviknight @ Leftovers
Ability: Pressure
Tera Type: Dragon
EVs: 252 HP / 168 Def / 88 SpD
Impish Nature
- Brave Bird
- Roost
- Defog
- U-turn

Ogerpon-Wellspring @ Wellspring Mask
Ability: Water Absorb
Tera Type: Water
EVs: 252 Atk / 4 Def / 252 Spe
Jolly Nature
- Ivy Cudgel
- Horn Leech
- Swords Dance
- Substitute

Garganacl @ Leftovers
Ability: Purifying Salt
Tera Type: Ghost
EVs: 252 HP / 4 Def / 252 SpD
Careful Nature
- Salt Cure
- Recover
- Protect
- Earthquake
`;

// National Dex: one Mega, one Z-Move user, Tera available to all.
const ND_A = `
Charizard @ Charizardite Y
Ability: Blaze
Tera Type: Fire
EVs: 4 Def / 252 SpA / 252 Spe
Timid Nature
- Fire Blast
- Solar Beam
- Focus Blast
- Roost

Landorus-Therian @ Flyinium Z
Ability: Intimidate
Tera Type: Flying
EVs: 252 Atk / 4 Def / 252 Spe
Jolly Nature
- Earthquake
- Fly
- Swords Dance
- Stealth Rock

Dragonite @ Heavy-Duty Boots
Ability: Multiscale
Tera Type: Normal
EVs: 252 Atk / 4 SpD / 252 Spe
Adamant Nature
- Dragon Dance
- Extreme Speed
- Earthquake
- Roost

Corviknight @ Leftovers
Ability: Pressure
Tera Type: Dragon
EVs: 252 HP / 168 Def / 88 SpD
Impish Nature
- Brave Bird
- Roost
- Defog
- U-turn

Tornadus-Therian @ Heavy-Duty Boots
Ability: Regenerator
Tera Type: Steel
EVs: 252 HP / 4 SpA / 252 Spe
Timid Nature
- Hurricane
- Knock Off
- U-turn
- Taunt

Gliscor @ Toxic Orb
Ability: Poison Heal
Tera Type: Water
EVs: 244 HP / 36 Def / 228 SpD
Careful Nature
- Earthquake
- Toxic
- Protect
- Knock Off
`;

const ND_B = `
Ogerpon-Hearthflame @ Hearthflame Mask
Ability: Mold Breaker
Tera Type: Fire
EVs: 252 Atk / 4 Def / 252 Spe
Jolly Nature
- Ivy Cudgel
- Horn Leech
- Swords Dance
- Knock Off

Scizor @ Scizorite
Ability: Technician
Tera Type: Steel
EVs: 248 HP / 44 Atk / 216 SpD
Adamant Nature
- Bullet Punch
- U-turn
- Swords Dance
- Roost

Tapu Koko @ Electrium Z
Ability: Electric Surge
Tera Type: Electric
EVs: 4 Def / 252 SpA / 252 Spe
Timid Nature
- Thunderbolt
- Dazzling Gleam
- U-turn
- Taunt

Heatran @ Leftovers
Ability: Flash Fire
Tera Type: Grass
EVs: 252 HP / 4 SpA / 252 SpD
Calm Nature
- Magma Storm
- Earth Power
- Stealth Rock
- Taunt

Toxapex @ Rocky Helmet
Ability: Regenerator
Tera Type: Fairy
EVs: 252 HP / 252 Def / 4 SpD
Bold Nature
- Scald
- Recover
- Haze
- Toxic Spikes

Garchomp @ Choice Scarf
Ability: Rough Skin
Tera Type: Steel
EVs: 252 Atk / 4 Def / 252 Spe
Jolly Nature
- Earthquake
- Outrage
- Stone Edge
- Fire Fang
`;

const pack = t => Teams.pack(Teams.import(t));
module.exports = { OU_A: pack(OU_A), OU_B: pack(OU_B), ND_A: pack(ND_A), ND_B: pack(ND_B),
  raw: { OU_A, OU_B, ND_A, ND_B } };
