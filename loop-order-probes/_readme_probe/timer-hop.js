// README.md:117, the "step 5" half: an immediate that a timer callback queues "waits for step 4 of the next turn, after the next poll".
// A timer callback writes to the peer (so the next poll has a readable socket), starts TASK and queues an immediate.
const net = require("net");
const fs = require("fs");
const { MessageChannel } = require("worker_threads");
const TASK = process.argv[2] || "none";
const N = +(process.argv[3] || 200);
let stats = null;
try { stats = require("bun:internal-for-testing").getEventLoopStats; } catch {}
const polls = () => (stats ? stats().iteration : 0);
const { port1, port2 } = new MessageChannel();
port2.on("message", () => {});
let before = 0, zeroPolls = 0, round = 0;
let received = false, serverSocket, client;
const server = net.createServer(socket => {
  serverSocket = socket;
  socket.on("data", () => { received = true; socket.write("go"); });
  socket.write("go");
});
server.listen(0, "127.0.0.1", () => {
  client = net.connect(server.address().port, "127.0.0.1");
  client.on("data", () => {
    if (round++ === N) {
      console.log(`${TASK}: the timer's immediate ran before the next poll in ${before} of ${N} rounds` + (stats ? ` (0 polls between the timer and its immediate: ${zeroPolls})` : ""));
      port1.close(); port2.close(); client.destroy(); serverSocket.destroy(); server.close();
      return;
    }
    setTimeout(() => {
      received = false;
      const p = polls();
      client.write("x");
      if (TASK === "port") port1.postMessage(1);
      else if (TASK === "stat") fs.stat(".", () => {});
      setImmediate(() => {
        if (!received) before++;
        if (stats && polls() - p === 0) zeroPolls++;
      });
    }, 1);
  });
});
