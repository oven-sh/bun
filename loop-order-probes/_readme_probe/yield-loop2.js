const { getEventLoopStats } = require("bun:internal-for-testing");
const polls = () => getEventLoopStats().iteration;
const net = require("net"), fs = require("fs");
const { MessageChannel } = require("worker_threads");
const BG = process.argv[2] || "none";
const N = 2000;
const { port1, port2 } = new MessageChannel();
let stop = false, msgs = 0, stats = 0;
port2.on("message", () => { msgs++; if (!stop && BG === "port") port1.postMessage(1); });
function bgStat() { stats++; if (!stop) fs.stat(".", bgStat); }
const server = net.createServer(s => s.write("go"));
server.listen(0, "127.0.0.1", () => {
  const c = net.connect(server.address().port, "127.0.0.1");
  c.once("data", async () => {
    if (BG === "stat") bgStat();
    if (BG === "port") port1.postMessage(1);
    let noPoll = 0; const hist = {};
    for (let i = 0; i < N; i++) {
      const p = polls(); const m = msgs + stats;
      await new Promise(r => setImmediate(r));
      const d = polls() - p;
      const key = `polls=${d},tasksBetween=${Math.min(msgs + stats - m, 3)}`;
      hist[key] = (hist[key] || 0) + 1;
      if (d === 0) noPoll++;
    }
    stop = true;
    console.log(`background=${BG}: ${noPoll} of ${N} yields without a poll; msgs=${msgs} stats=${stats}`, JSON.stringify(hist));
    port1.close(); port2.close(); c.destroy(); server.close();
  });
});
