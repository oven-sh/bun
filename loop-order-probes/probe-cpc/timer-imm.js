const { getEventLoopStats } = require("bun:internal-for-testing");
const N = +process.argv[2] || 200;
const it = () => getEventLoopStats().iteration;
function run(name, body) { return new Promise(r => setTimeout(() => { const s = it(); body(() => { console.log(String(it() - s).padStart(6), "polls /", N, " ", name); r(); }); }, 5)); }
(async () => {
  await run("timer(1) chain (no immediates)", done => { let n = 0; const go = () => setTimeout(() => { if (++n < N) go(); else done(); }, 1); go(); });
  await run("timer(1) -> setImmediate -> timer(1) cycle", done => { let n = 0; const go = () => setTimeout(() => setImmediate(() => { if (++n < N) go(); else done(); }), 1); go(); });
})();
