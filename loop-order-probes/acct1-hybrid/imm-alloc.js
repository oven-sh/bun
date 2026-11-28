const { heapStats } = require("bun:jsc");
function f(a, b) {}
const self = {};
Bun.gc(true);
const before = heapStats().objectTypeCounts;
const N = 10000;
for (let i = 0; i < N; i++) setImmediate(f, self, false);
const after = heapStats().objectTypeCounts;
const out = {};
for (const k of Object.keys(after)) { const d = (after[k] || 0) - (before[k] || 0); if (Math.abs(d) >= N / 2) out[k] = d; }
console.log(JSON.stringify(out));
