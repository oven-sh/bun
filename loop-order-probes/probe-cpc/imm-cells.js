const { heapStats } = require("bun:jsc");
const N = +process.argv[2] || 10000;
function diff(a, b) { const out = {}; for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = (b[k] || 0) - (a[k] || 0); if (Math.abs(d) >= N / 2) out[k] = d; } return out; }
function emitClose(self, isException) {}
const self = {};
const before = heapStats().objectTypeCounts;
const pb = heapStats().protectedObjectTypeCounts;
for (let i = 0; i < N; i++) setImmediate(emitClose, self, false);
const after = heapStats().objectTypeCounts;
const pa = heapStats().protectedObjectTypeCounts;
console.log("pending 2-arg immediates:", N, "cells delta:", JSON.stringify(diff(before, after)), "protected delta:", JSON.stringify(diff(pb, pa)));
setImmediate(() => {
  const b2 = heapStats().objectTypeCounts;
  for (let i = 0; i < N; i++) setImmediate(emitClose);
  const a2 = heapStats().objectTypeCounts;
  console.log("pending 0-arg immediates:", N, "cells delta:", JSON.stringify(diff(b2, a2)));
  setImmediate(() => {
    const b3 = heapStats().objectTypeCounts;
    for (let i = 0; i < N; i++) setImmediate(emitClose, self);
    const a3 = heapStats().objectTypeCounts;
    console.log("pending 1-arg immediates:", N, "cells delta:", JSON.stringify(diff(b3, a3)));
  });
});
