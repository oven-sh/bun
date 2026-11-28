// Counts JS-thread poll iterations (us_internal_loop_pre) per workload on a Bun build.
const { getEventLoopStats } = require("bun:internal-for-testing");
const fs = require("fs");
const net = require("net");
const N = +process.env.N || 100;
const it = () => getEventLoopStats().iteration;
const results = [];
function run(name, body) {
  return new Promise(resolve => {
    // start each workload from a timer so that the loop is in a steady state
    setTimeout(() => {
      const start = it();
      body(() => {
        const end = it();
        results.push([name, end - start]);
        resolve();
      });
    }, 5);
  });
}
(async () => {
  await run("setImmediate hops", done => { let n = 0; const go = () => setImmediate(() => { if (++n < N) go(); else done(); }); go(); });
  await run("fs.stat -> setImmediate ping-pong", done => { let n = 0; const go = () => fs.stat(__filename, () => setImmediate(() => { if (++n < N) go(); else done(); })); go(); });
  await run("fs.stat round trips (no immediates)", done => { let n = 0; const go = () => fs.stat(__filename, () => { if (++n < N) go(); else done(); }); go(); });
  await run("setTimeout(1) chain", done => { let n = 0; const go = () => setTimeout(() => { if (++n < N) go(); else done(); }, 1); go(); });
  await new Promise(resolve => {
    const server = net.createServer(s => { s.on("data", d => s.write(d)); s.on("error", () => {}); });
    server.listen(0, "127.0.0.1", () => {
      const c = net.connect(server.address().port, "127.0.0.1", async () => {
        c.setNoDelay(true);
        await run("net echo round trips", done => { let n = 0; c.on("data", function f() { if (++n < N) c.write("x"); else { c.off("data", f); done(); } }); c.write("x"); });
        await run("net 'data' -> setImmediate -> write", done => { let n = 0; c.on("data", function f() { setImmediate(() => { if (++n < N) c.write("x"); else { c.off("data", f); done(); } }); }); c.write("x"); });
        c.destroy(); server.close(resolve);
      });
    });
  });
  await new Promise(resolve => {
    const server = net.createServer(s => { s.on("error", () => {}); s.on("end", () => s.end()); s.resume(); });
    server.listen(0, "127.0.0.1", async () => {
      const port = server.address().port;
      await run("net connect+destroy round trips (client 'close' to next connect)", done => { let n = 0; const go = () => { const c = net.connect(port, "127.0.0.1", () => c.destroy()); c.on("close", () => { if (++n < N) go(); else done(); }); }; go(); });
      server.close(resolve);
    });
  });
  for (const [name, d] of results) console.log(String(d).padStart(6), "polls /", N, " ", name);
})();
