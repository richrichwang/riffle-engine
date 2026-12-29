// Same ranges, stacks and wager menus as v1.3. Freeze these before development.
import { panel } from './panel.mjs';
import { fresh } from './river13-panel.mjs';
export const seed14 = 401581249;
export const holdout14 = panel(seed14, 8).map(({ board }, i) => ({ ...fresh[i % 3], board }));
