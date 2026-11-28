// README.md:117: "An immediate that step 4 or step 5 queues waits for step 4 of the next turn, after the next poll."
// Shape: a socket 'data' callback (a polled turn) queues I1. I1 (step 4) writes to the peer, so the next poll has a
// readable socket; it starts TASK (argv[2]) and queues I2. I2 reports whether the peer's 'data' ran (= a poll ran) first.
// TASK: none | port (MessagePort message) | stat (fs.stat) | bc (BroadcastChannel) | pbkdf2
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
const bc1 = new BroadcastChannel("x"), bc2 = new BroadcastChannel("x");
bc2.onmessage = () => {};
let before = 0, after = 0, zeroPolls = 0, round = 0;
let received = false, serverSocket, client;
const server = net.createServer(socket => {
  serverSocket = socket;
  socket.on("data", () => { received = true; socket.write("go"); });
  socket.write("go");
});
server.listen(0, "127.0.0.1", () => {
  client = net.connect(server.address().port, "127.0.0.1");
  client.on("data", () => {
    // an I/O callback: this turn polled
    if (round++ === N) {
      console.log(`${TASK}: chained immediate ran before the next poll in ${before} of ${N} rounds` + (stats ? ` (0 polls between the two immediates: ${zeroPolls})` : ""));
      port1.close(); port2.close(); bc1.close(); bc2.close(); client.destroy(); serverSocket.destroy(); server.close();
      return;
    }
    setImmediate(() => {
      // I1: step 4 of the turn that polled
      received = false;
      const p = polls();
      client.write("x");
      if (TASK === "port") port1.postMessage(1);
      else if (TASK === "stat") fs.stat(".", () => {});
      else if (TASK === "bc") bc1.postMessage(1);
      else if (TASK === "pbkdf2") require("crypto").pbkdf2("a", "b", 1, 8, "sha256", () => {});
      setImmediate(() => {
        // I2: queued by step 4
        if (received) after++; else before++;
        if (stats && polls() - p === 0) zeroPolls++;
      });
    });
  });
});
