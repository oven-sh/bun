// A file that threw runs again. The closures of each run create objects below the prototype of their own run.
globalThis.runs = [];
for (let attempt = 0; attempt < 3; attempt++) {
  try {
    require("./flaky.cjs");
  } catch {}
}
for (const run of runs) console.log(run());
