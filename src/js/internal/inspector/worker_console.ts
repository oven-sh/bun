// Loaded in a node:worker_threads worker when a debugger enables Runtime: its console is written in JavaScript.
const consoleOfInspector = require("node:inspector").console;
const consoleOfWorker = globalThis.console;

let isInCall = false;
for (const name of Object.keys(consoleOfInspector)) {
  const report = consoleOfInspector[name];
  const print = consoleOfWorker[name];
  if (typeof report !== "function" || typeof print !== "function") continue;
  consoleOfWorker[name] = {
    [name](...args: unknown[]) {
      // Some of the methods call others.
      if (isInCall) return print.$apply(this, args);
      isInCall = true;
      try {
        report.$apply(undefined, args);
        return print.$apply(this, args);
      } finally {
        isInCall = false;
      }
    },
  }[name];
}

export default {};
