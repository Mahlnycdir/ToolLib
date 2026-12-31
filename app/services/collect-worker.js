// Runs the expressions of a query away from the window (0.56.1), so collect.js can end them when they take too long.
//   { id, job: { name, vars }, title, text } → { ready } (loaded, the clock starts) → { id, result }
import { lookIn } from './collect-match.js';

self.onmessage = ({ data }) => {
  self.postMessage({ ready: true });
  self.postMessage({ id: data.id, result: lookIn(data.job, data.title, data.text) });
};
