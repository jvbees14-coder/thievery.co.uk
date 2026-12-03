/* Cellular Garden — the pattern library. Classic public-domain patterns from
   the Game of Life's history, as RLE. Each one is checked by test (see README). */
(function (root) {
'use strict';
const PATTERNS = [
  // Spaceships
  { id: 'glider', cat: 'Spaceships', name: 'Glider', rle: 'bo$2bo$3o!', note: 'The smallest spaceship. Found by Richard Guy, 1970. Moves one cell diagonally every 4 generations.' },
  { id: 'lwss', cat: 'Spaceships', name: 'Lightweight spaceship', rle: 'bo2bo$o$o3bo$4o!', note: 'Flies sideways at half the speed of light (c/2).' },
  { id: 'mwss', cat: 'Spaceships', name: 'Middleweight spaceship', rle: '3bo$bo3bo$o$o4bo$5o!', note: 'A longer cousin of the LWSS, same speed.' },
  { id: 'hwss', cat: 'Spaceships', name: 'Heavyweight spaceship', rle: '3b2o$bo4bo$o$o5bo$6o!', note: 'The biggest of the three classic ships.' },
  { id: 'loafer', cat: 'Spaceships', name: 'Loafer', rle: 'b2o2bob2o$o2bo2b2o$bobo$2bo$8bo$6b3o$5bo$6bo$7b2o!', note: 'A slow ship (c/7), found by Josh Ball in 2013.' },
  { id: 'copperhead', cat: 'Spaceships', name: 'Copperhead', rle: 'b2o2b2o$3b2o$3b2o$obo2bobo$o6bo2$o6bo$b2o2b2o$2b4o2$3b2o$3b2o!', note: 'A c/10 ship found by "zdr" in 2016, 46 years after Life began.' },
  // Oscillators
  { id: 'blinker', cat: 'Oscillators', name: 'Blinker', rle: '3o!', note: 'Period 2. The commonest oscillator in random soups.' },
  { id: 'toad', cat: 'Oscillators', name: 'Toad', rle: 'b3o$3o!', note: 'Period 2.' },
  { id: 'beacon', cat: 'Oscillators', name: 'Beacon', rle: '2o$2o$2b2o$2b2o!', note: 'Period 2: two blocks winking at each other.' },
  { id: 'pulsar', cat: 'Oscillators', name: 'Pulsar', rle: '2b3o3b3o2$o4bobo4bo$o4bobo4bo$o4bobo4bo$2b3o3b3o2$2b3o3b3o$o4bobo4bo$o4bobo4bo$o4bobo4bo2$2b3o3b3o!', note: 'Period 3, 48 cells, perfectly symmetrical.' },
  { id: 'pentadecathlon', cat: 'Oscillators', name: 'Pentadecathlon', rle: '2bo4bo$2ob4ob2o$2bo4bo!', note: 'Period 15. Grows from a row of ten cells.' },
  { id: 'galaxy', cat: 'Oscillators', name: "Kok's galaxy", rle: '2ob6o$2ob6o$2o7b$2o5b2o$2o5b2o$2o5b2o$7b2o$6ob2o$6ob2o!', note: 'Period 8. Spins like a pinwheel.' },
  // Still lifes
  { id: 'block', cat: 'Still lifes', name: 'Block', rle: '2o$2o!', note: 'Four cells, each with three neighbours. Never changes.' },
  { id: 'beehive', cat: 'Still lifes', name: 'Beehive', rle: 'b2o$o2bo$b2o!', note: 'The second commonest still life.' },
  { id: 'loaf', cat: 'Still lifes', name: 'Loaf', rle: 'b2o$o2bo$bobo$2bo!', note: 'Seven cells.' },
  { id: 'boat', cat: 'Still lifes', name: 'Boat', rle: '2o$obo$bo!', note: 'Five cells.' },
  { id: 'eater', cat: 'Still lifes', name: 'Eater', rle: '2o$obo$2bo$2b2o!', note: 'Eats gliders that hit it the right way and repairs itself.' },
  // Methuselahs
  { id: 'rpent', cat: 'Methuselahs', name: 'R-pentomino', rle: 'b2o$2o$bo!', note: 'Five cells that churn for 1,103 generations and throw out six gliders.' },
  { id: 'acorn', cat: 'Methuselahs', name: 'Acorn', rle: 'bo$3bo$2o2b3o!', note: 'Seven cells, 5,206 generations, 633 cells at the end.' },
  { id: 'diehard', cat: 'Methuselahs', name: 'Diehard', rle: '6bo$2o$bo3b3o!', note: 'Vanishes completely after exactly 130 generations.' },
  { id: 'pi', cat: 'Methuselahs', name: 'Pi-heptomino', rle: '3o$obo$obo!', note: 'Seven cells shaped like π; settles after 173 generations.' },
  { id: 'rabbits', cat: 'Methuselahs', name: 'Rabbits', rle: 'o3b3o$3o2bo$bo!', note: 'Nine cells that last 17,331 generations. Try warp speed.' },
  // Guns and puffers
  { id: 'gosper', cat: 'Guns & puffers', name: 'Gosper glider gun', rle: '24bo$22bobo$12b2o6b2o12b2o$11bo3bo4b2o12b2o$2o8bo5bo3b2o$2o8bo3bob2o4bobo$10bo5bo7bo$11bo3bo$12b2o!', note: 'The first gun, found by Bill Gosper in 1970. A glider every 30 generations, forever.' },
  { id: 'simkin', cat: 'Guns & puffers', name: 'Simkin glider gun', rle: '2o5b2o$2o5b2o2$4b2o$4b2o5$22b2ob2o$21bo5bo$21bo6bo2b2o$21b3o3bo3b2o$26bo4$20b2o$20bo$21b3o$23bo!', note: 'The smallest gun known (36 cells, Michael Simkin, 2015). A glider every 120 generations.' },
  { id: 'switch10', cat: 'Guns & puffers', name: 'Ten-cell infinite growth', rle: '6bo$4bob2o$4bobo$4bo$2bo$obo!', note: 'A puffer: it builds a switch engine that crawls away forever, laying blocks.' },
  { id: 'switch5', cat: 'Guns & puffers', name: '5×5 infinite growth', rle: '3obo$o$3b2o$b2obo$obobo!', note: 'The smallest square that grows forever.' },
  { id: 'line', cat: 'Guns & puffers', name: 'One-line infinite growth', rle: '8ob5o3b3o6b7ob5o!', note: 'A single row of cells that grows forever: two puffers.' },
  // Other rules
  { id: 'replicator', cat: 'Other rules', name: 'HighLife replicator', rule: 'B36/S23', rle: '2b3o$bo2bo$o3bo$o2bo$3o!', note: 'In HighLife (B36/S23) this copies itself, again and again.' },
  { id: 'storm', cat: 'Other rules', name: "Brian's Brain spark", rule: 'B2/S/C3', rle: '2A!', note: "Two firing cells in Brian's Brain (B2/S/C3) set off a storm of tiny ships." },
];
const api = { PATTERNS };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else Object.assign(root, { CGPatterns: api });
})(typeof self !== 'undefined' ? self : this);
