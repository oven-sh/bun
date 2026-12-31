// Loaded in a node:worker_threads worker when a debugger enables Runtime: its console is written in JavaScript.
const inspectorConsole = require("node:inspector").console;
const workerConsole = globalThis.console;

let isInCall = false;
for (const name of Object.keys(inspectorConsole)) {
  const report = inspectorConsole[name];
  const print = workerConsole[name];
  if (typeof report !== "function" || typeof print !== "function") continue;
  workerConsole[name] = {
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
