// A Worker posts messages to the main thread while the main thread runs a "yield to I/O" loop of awaited setImmediates,
// each after ~20us of work. Counts the yields during which the loop did not poll (README.md:117: none).
const { getEventLoopStats } = require("bun:internal-for-testing");
const polls = () => getEventLoopStats().iteration;
const net = require("net");
const { Worker } = require("worker_threads");
function busy(us) { const end = performance.now() + us / 1000; while (performance.now() < end) {} }
const N = 5000;
const worker = new Worker(`
  const { parentPort } = require("worker_threads");
  const t = setInterval(() => { for (let i = 0; i < 20; i++) parentPort.postMessage(i); }, 0);
  parentPort.on("message", () => clearInterval(t));
`, { eval: true });
let msgs = 0;
worker.on("message", () => { msgs++; });
worker.once("message", () => {
  const server = net.createServer(s => s.write("go"));
  server.listen(0, "127.0.0.1", () => {
    const c = net.connect(server.address().port, "127.0.0.1");
    c.once("data", async () => {
      let noPoll = 0; const m0 = msgs;
      for (let i = 0; i < N; i++) {
        busy(20);
        const p = polls();
        await new Promise(r => setImmediate(r));
        if (polls() === p) noPoll++;
      }
      console.log(`${noPoll} of ${N} setImmediate yields returned without a poll (worker messages meanwhile: ${msgs - m0})`);
      worker.postMessage("stop"); c.destroy(); server.close(); worker.terminate();
    });
  });
});
