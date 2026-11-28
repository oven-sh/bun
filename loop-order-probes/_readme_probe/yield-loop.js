// The common "yield to I/O" idiom: a loop that awaits setImmediate between chunks of work, started from an I/O callback,
// while unrelated work completes as tasks (argv[2]: none | stat | port | fetchfile).
// Counts the yields that returned with no poll of the loop in between (README.md:117 says: none).
const { getEventLoopStats } = require("bun:internal-for-testing");
const polls = () => getEventLoopStats().iteration;
const net = require("net"), fs = require("fs");
const { MessageChannel } = require("worker_threads");
const BG = process.argv[2] || "none";
const N = 2000;
const { port1, port2 } = new MessageChannel();
let stop = false;
port2.on("message", () => { if (!stop && BG === "port") port1.postMessage(1); });
function bgStat() { if (!stop) fs.stat(".", bgStat); }
const server = net.createServer(s => s.write("go"));
server.listen(0, "127.0.0.1", () => {
  const c = net.connect(server.address().port, "127.0.0.1");
  c.once("data", async () => {
    if (BG === "stat") bgStat();
    if (BG === "port") port1.postMessage(1);
    let noPoll = 0;
    for (let i = 0; i < N; i++) {
      const p = polls();
      await new Promise(r => setImmediate(r));
      if (polls() === p) noPoll++;
    }
    stop = true;
    console.log(`background=${BG}: ${noPoll} of ${N} setImmediate yields returned without a poll`);
    port1.close(); port2.close(); c.destroy(); server.close();
  });
});
