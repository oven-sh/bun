// "Yield to I/O" loop: for each chunk, start one unit of background work (argv[2]), then `await` a setImmediate.
// Counts yields during which the loop did not poll. README.md:117 says every such immediate waits for the next poll.
const { getEventLoopStats } = require("bun:internal-for-testing");
const polls = () => getEventLoopStats().iteration;
const net = require("net"), fs = require("fs");
const { MessageChannel } = require("worker_threads");
const BG = process.argv[2] || "none";
const BUSY_US = +(process.argv[3] || 0);
const N = 2000;
const { port1, port2 } = new MessageChannel();
let tasks = 0;
port2.on("message", () => { tasks++; });
function busy(us) { const end = performance.now() + us / 1000; while (performance.now() < end) {} }
const server = net.createServer(s => s.write("go"));
server.listen(0, "127.0.0.1", () => {
  const c = net.connect(server.address().port, "127.0.0.1");
  c.once("data", async () => {
    let noPoll = 0;
    for (let i = 0; i < N; i++) {
      if (BG === "port") port1.postMessage(1);
      else if (BG === "stat") fs.stat(".", () => { tasks++; });
      if (BUSY_US) busy(BUSY_US);
      const p = polls();
      await new Promise(r => setImmediate(r));
      if (polls() === p) noPoll++;
    }
    console.log(`background=${BG} busy=${BUSY_US}us: ${noPoll} of ${N} setImmediate yields returned without a poll (tasks seen: ${tasks})`);
    port1.close(); port2.close(); c.destroy(); server.close();
  });
});
