function cb() {}
const N = +process.argv[2] || 10000;
console.error("=== BEFORE");
Bun.unsafe.mimallocDump();
for (let i = 0; i < N; i++) setImmediate(cb);
console.error("=== AFTER queuing", N, "immediates");
Bun.unsafe.mimallocDump();
