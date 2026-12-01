const {Teams} = require('pokemon-showdown');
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


module.exports = {myTeam, oppTeam};
