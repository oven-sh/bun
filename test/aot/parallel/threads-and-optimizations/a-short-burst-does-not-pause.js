// A burst pauses between its stretches, and not behind the last one: the long loop pauses, and the thousand short ones do not.
// Env: BUN_JSC_useJSThreads=1
// Flags: --aot-testing=ShareEverything
// COUNTER: operationAOTPauseBurst >= 5
// COUNTER: operationAOTPauseBurst <= 100
function mix(row) {
  let hash = 0;
  for (let j = 0; j < row.length; j++) row[j] = hash = Math.imul(hash, 31) ^ (row[j] + j);
  return hash;
}
const rows = [new Int32Array(67), new Int32Array(20000)];
new Thread(() => mix(rows[0])).join();
for (let n = 0; n < 1000; n++) mix(rows[0]);
console.log(mix(rows[0]), mix(rows[1]));
