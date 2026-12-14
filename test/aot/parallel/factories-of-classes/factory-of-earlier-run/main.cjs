// A file that threw runs again, and calls the factory that its first run has left behind.
globalThis.runs = [];
for (let attempt = 0; attempt < 3; attempt++) {
  try {
    require("./flaky.cjs");
  } catch {}
}
for (const run of runs) console.log(run());
