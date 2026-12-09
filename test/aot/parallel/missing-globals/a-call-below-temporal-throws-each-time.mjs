// BUN_JSC_useTemporal=0 takes the global Temporal away, and with it all that lies below it. Each call below the name throws what a read of a name that is not defined throws.
// Env: BUN_JSC_useTemporal=0
let errors = 0;
for (let turn = 0; turn < 3; turn++) {
  try {
    Temporal.Now.instant();
  } catch (error) {
    if (error instanceof ReferenceError) errors++;
  }
}
console.log(errors);
