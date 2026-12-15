// RUN: lower
// OPTIONS: builtin-modules
// DIAGNOSTIC: TS100309 import-defer-is-written-as-a-call.js:8
// DIAGNOSTIC: TS100309 import-defer-is-written-as-a-call.js:11
// DIAGNOSTIC: TS100309 import-defer-is-written-as-a-call.js:13

// `import.defer(..)`: `bun run` runs each call. The build has no form for the call yet, so it refuses each, also where the call never runs.
const later = await import.defer("node:path");
console.log(typeof later.join);
function neverCalled() {
  return import.defer("node:fs", {});
}
if (false) import . defer("node:os");
