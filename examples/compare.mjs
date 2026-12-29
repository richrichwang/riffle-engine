// Run after installing the tarball. No browser or network required.
import { solveRiverAuto, evaluateArena, toSpot, riverBackend } from '@riffle/engine';
import settings from '@riffle/engine/arena-example.json' with { type: 'json' };

// One of the validation boards where all three choices differ.
const spot = toSpot({ ...settings, board: 'Qc Th 3c 6h 6s' });
const variants = [
  ['Defensive', { averaging: 'adaptive' }],
  ['Budgeted', { averaging: 'adaptive', recencyBudget: spot.pot * 0.000025 }],
  ['Recent', { averaging: 'recent' }],
];
const games = variants.map(([name, options]) => ({
  name,
  solution: solveRiverAuto(spot, 500, options),
}));
const { deals, matrix, profiles } = evaluateArena(
  games[0].solution,
  games.map(({ name, solution }) => ({ name, strategy: solution.strategy })),
);
console.log(riverBackend(), deals, 'legal deals');
console.table(
  profiles.map(({ name, floorEV, exploitability }, i) => ({
    name,
    OOP_floor: floorEV[0],
    IP_floor: floorEV[1],
    exploitability,
    edge_vs_defensive: matrix[i][0].edge,
  })),
);
