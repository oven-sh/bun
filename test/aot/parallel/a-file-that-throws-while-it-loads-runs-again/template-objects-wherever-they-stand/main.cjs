// A tagged template has one array for each run of its file wherever it stands: in fields and blocks of classes, defaults of parameters, accessors, computed names, async functions and arrows inside arrows.
globalThis.attempt = 0;
globalThis.left = [];
for (let turn = 0; turn < 3; turn++) {
  try {
    require("./throws.cjs");
  } catch (error) {
    console.log(error.message);
  }
}
(async () => {
  const runs = [];
  for (const all of left) runs.push(await all());
  for (const run of runs) console.log(run.map(found => found.size).join());
  console.log(new Set(runs.flatMap(run => run.flatMap(found => [...found]))).size);
})();
