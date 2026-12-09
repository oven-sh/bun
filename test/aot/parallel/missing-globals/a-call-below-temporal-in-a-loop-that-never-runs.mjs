// BUN_JSC_useTemporal=0 takes the global Temporal away, and with it all that lies below it. No statement of this program that names Temporal ever runs: the list is empty.
// Env: BUN_JSC_useTemporal=0
const stamps = [];
for (const item of JSON.parse("[]")) stamps.push(Temporal.Now.instant().epochMilliseconds + item);
console.log(stamps.length);
