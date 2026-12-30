// require-cache.test.ts runs this on a debug build. It loads one module <loads> times, takes it out of require.cache
// after each load, and prints what happened as one line of JSON. It has no limit of its own: the test is the judge.
// argv: <require|import> <module> <loads> [size of a string to hold until exit]
const { heapStats } = require("bun:jsc");
const [kind, target, count, held] = process.argv.slice(2);
const loads = Number(count);
// The keys of require.cache are paths. The file:// URL that import.meta.resolve() returns is not one of them.
const key = require.resolve(target);
// The cells that one load of a module makes.
const cellTypes = [
  "Module",
  "ModuleRecord",
  "ModuleNamespaceObject",
  "JSModuleEnvironment",
  "JSSourceCode",
  "ProgramExecutable",
  "ModuleProgramExecutable",
  "FunctionExecutable",
  "UnlinkedProgramCodeBlock",
  "UnlinkedModuleProgramCodeBlock",
];

function liveCells() {
  // As in Node, require() adds each module it loads to the `children` of the module that asked.
  module.children.length = 0;
  Bun.gc(true);
  const { objectTypeCounts } = heapStats();
  // Only the numbers: the object that heapStats() returns is about 80 cells itself.
  const counts = [];
  for (let i = 0; i < cellTypes.length; i++) counts.push(objectTypeCounts[cellTypes[i]] ?? 0);
  return counts;
}

(async () => {
  if (held) globalThis.held = Buffer.alloc(Number(held), "a").toString("latin1");
  let fresh = 0;
  let cached = 0;
  let evicted = 0;
  let previous, before;
  for (let i = 0; i < loads; i++) {
    const loaded = kind === "require" ? require(key) : await import(key);
    // A module that was evaluated again has a new exports object, or a new namespace.
    if (loaded !== previous) fresh++;
    previous = loaded;
    if (key in require.cache) cached++;
    delete require.cache[key];
    if (!(key in require.cache)) evicted++;
    // The counts are level from the second load on.
    if (i === 1) before = liveCells();
  }
  const after = liveCells();
  // A type that gained a cell for every second load or more: the loads leak it. Fewer are cells that are made once.
  const cells = {};
  for (let i = 0; i < cellTypes.length; i++) {
    if (after[i] - before[i] >= loads / 2) cells[cellTypes[i]] = after[i] - before[i];
  }
  console.log(JSON.stringify({ loads, fresh, cached, evicted, cells }));
})();
