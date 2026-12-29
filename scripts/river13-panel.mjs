// Fresh boards, locked before evaluating either Riffle schedule.
import { panel } from './panel.mjs';
export const seed13 = 133749013;
export const fresh = panel(seed13, 8).map((c, i) => ({
  ...c,
  stack: [675, 450, 575][i % 3],
  bets: [0.25, 0.5, 0.75, 1, 1.5, 2],
  raises: [0.5, 1, 1.5],
  cap: 3,
}));
