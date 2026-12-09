// BUN_JSC_useTemporal=0 takes the global Temporal away. The program lays an object of its own under the name, by a key that the build does not see, as a package does that fills in what a runtime lacks.
// What lies below that object is the program's: a function of its own, and a function of the engine that is no part of Temporal.
// Env: BUN_JSC_useTemporal=0
const shims = { Temporal: { Now: { instant: () => ({ epochMilliseconds: 5 }) }, Instant: { from: Date.parse } } };
for (const name of Object.keys(shims)) globalThis[name] ??= shims[name];
let own = 0;
for (let turn = 0; turn < 3; turn++) {
  try {
    if (Temporal.Now.instant().epochMilliseconds === 5) own++;
  } catch (error) {
    console.log(error.constructor.name + ": " + error.message);
  }
}
let parsed = 0;
for (let turn = 0; turn < 3; turn++) {
  try {
    if (Temporal.Instant.from("1970-01-01T00:00Z") === 0) parsed++;
  } catch (error) {
    console.log(error.constructor.name + ": " + error.message);
  }
}
console.log(own, parsed);
