// node only: loop iterations (uv metrics loopCount) per round trip, slope between N=100 and N=300
const { performance } = require("perf_hooks");
const fs = require("fs");
const shape = process.argv[2], N = +process.argv[3];
const count = () => performance.nodeTiming.uvMetricsInfo.loopCount;
let n = 0, start;
const done = () => console.log(shape, N, count() - start);
const shapes = {
  "timer-imm": () => setTimeout(() => setImmediate(() => { if (++n < N) shapes[shape](); else done(); }), 1),
  "stat-imm": () => fs.stat(".", () => setImmediate(() => { if (++n < N) shapes[shape](); else done(); })),
  "timer-only": () => setTimeout(() => { if (++n < N) shapes[shape](); else done(); }, 1),
  "stat-only": () => fs.stat(".", () => { if (++n < N) shapes[shape](); else done(); }),
  "imm-chain": () => setImmediate(() => { if (++n < N) shapes[shape](); else done(); }),
};
setTimeout(() => { start = count(); shapes[shape](); }, 10);
