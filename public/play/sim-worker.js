// Runs simulate() off the main thread for the card editor.
import { simulate } from "./sim.js";

self.onmessage = (e) => {
  try {
    const rep = simulate(e.data.rules, { games: e.data.games || 200, onProgress: (f) => self.postMessage({ progress: f }) });
    self.postMessage({ done: rep });
  } catch (err) {
    self.postMessage({ failed: err.message });
  }
};
