// BUN_JSC_useTemporal=0 takes the global Temporal away, and with it all that lies below it. The argument is a literal, so the build knows the whole call, and each call still throws what a read of a name that is not defined throws.
// Env: BUN_JSC_useTemporal=0
let epochs = 0;
let errors = 0;
for (let turn = 0; turn < 3; turn++) {
  try {
    epochs += Temporal.Instant.from("1970-01-01T00:00Z").epochMilliseconds + 1;
  } catch (error) {
    if (error instanceof ReferenceError) errors++;
  }
}
console.log(epochs, errors);
