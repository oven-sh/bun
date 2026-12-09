// Env of the executable: BUN_JSC_collectContinuously=1
// Env of the executable: BUN_JSC_collectContinuouslyPeriodMS=0
// Env of the executable: BUN_JSC_useGenerationalGC=0
// Env of the executable: BUN_JSC_minimumGCPauseMS=0
// Env of the executable: BUN_JSC_gcPauseScale=0
// Env of the executable: BUN_JSC_minimumMutatorUtilization=0.7
const array = Array.from({ length: 8 }, () => true);
for (const end = Date.now() + 10000; Date.now() < end;) {
  for (let i = 0; i < 1000; i++) {
    array.length = 1e6;
    array.length = 8;
  }
}
console.log(
  array.length,
  array.every(value => value === true),
);
