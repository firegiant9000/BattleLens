const {calculate, Generations, Pokemon, Move} = require('@smogon/calc');
const out = (...a) => console.log(...a);
const gen = Generations.get(9);
const t = (f) => { try { out('  ' + f()); } catch (e) { out('  ERROR: ' + e.message); } };
out('--- 4a. @smogon/calc Gen 9 with National Dex content');
t(() => calculate(gen, new Pokemon(gen, 'Metagross-Mega', {nature: 'Jolly', evs: {atk: 252, spe: 252}}), new Pokemon(gen, 'Skarmory', {nature: 'Impish', evs: {hp: 252, def: 252}, item: 'Rocky Helmet'}), new Move(gen, 'Meteor Mash')).desc());
t(() => calculate(gen, new Pokemon(gen, 'Dragonite', {nature: 'Adamant', evs: {atk: 252}, item: 'Flyinium Z'}), new Pokemon(gen, 'Ogerpon-Hearthflame', {teraType: 'Fire', item: 'Hearthflame Mask'}), new Move(gen, 'Fly', {useZ: true})).desc());
t(() => calculate(gen, new Pokemon(gen, 'Magearna', {nature: 'Modest', evs: {spa: 252}}), new Pokemon(gen, 'Iron Valiant', {evs: {hp: 4}}), new Move(gen, 'Dazzling Gleam')).desc());
t(() => calculate(gen, new Pokemon(gen, 'Magearna', {nature: 'Modest', evs: {spa: 252}}), new Pokemon(gen, 'Iron Valiant', {evs: {hp: 4}}), new Move(gen, 'Fleur Cannon')).desc());
t(() => calculate(gen, new Pokemon(gen, 'Heatran', {nature: 'Calm', evs: {spa: 4}}), new Pokemon(gen, 'Tornadus-Therian', {evs: {hp: 4}}), new Move(gen, 'Magma Storm')).desc());
t(() => calculate(gen, new Pokemon(gen, 'Pinsir-Mega', {nature: 'Jolly', evs: {atk: 252}}), new Pokemon(gen, 'Heatran', {evs: {hp: 252}}), new Move(gen, 'Return')).desc());

