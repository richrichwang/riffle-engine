import { runLab, type LabConfig } from './lab.js';
import { solveTurnConfig, turnReport, type TurnConfig } from './turnLab.js';

import { createStudySession, type StudyRequest } from './study.js';
const study = createStudySession();
type Request = StudyRequest | LabConfig | { mode: 'turn'; config: TurnConfig };
let last: { key: string; solution: ReturnType<typeof solveTurnConfig> } | undefined;
function runMap(c: TurnConfig) {
  const { line, hero, riverLine, ...tree } = c;
  const key = JSON.stringify(tree);
  if (!last || last.key !== key) {
    last = undefined;
    last = { key, solution: solveTurnConfig(c) };
  }
  return turnReport(c, last.solution);
}
self.onmessage = (event: MessageEvent<Request>) => {
  try {
    const msg = event.data;
    self.postMessage({
      report: 'mode' in msg ? (msg.mode === 'turn' ? runMap(msg.config) : study(msg)) : runLab(msg),
    });
  } catch (error) {
    self.postMessage({ error: (error as Error).message });
  }
};
