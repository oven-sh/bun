// BUN_JSC_useTemporal=0 takes the global Temporal away, and with it all that lies below it. The calls are in a function that runs many times, and each call throws what a read of a name that is not defined throws.
// Env: BUN_JSC_useTemporal=0
function later(hours) {
  return Temporal.Now.instant().add({ hours }).epochMilliseconds > 0;
}
let errors = 0;
for (let turn = 0; turn < 200; turn++) {
  try {
    later(turn);
  } catch (error) {
    if (error instanceof ReferenceError) errors++;
  }
}
console.log(errors);
