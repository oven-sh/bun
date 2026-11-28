const { getEventLoopStats } = require("bun:internal-for-testing");
const fs = require("fs");
const C = +process.argv[2] || 64, N = +process.argv[3] || 100000;
let done = 0; const s0 = getEventLoopStats().iteration;
function go() { fs.stat(__filename, () => { if (++done >= N) { if (done === N) console.log(`C=${C}: ${getEventLoopStats().iteration - s0} polls / ${N} completions = ${((getEventLoopStats().iteration - s0) / N).toFixed(3)} polls per completion`); return; } go(); }); }
for (let i = 0; i < C; i++) go();
