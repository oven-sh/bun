// The PR's test at node-timers.test.ts:778 ("an immediate that an immediate queues runs after the next poll"),
// plus ONE unrelated task between the two immediates (argv[2]: none | port | stat).
const net = require("net");
function pair(onData) {
  let serverSocket;
  const server = net.createServer(socket => { serverSocket = socket; socket.write("go"); });
  server.listen(0, "127.0.0.1", () => {
    const client = net.connect(server.address().port, "127.0.0.1");
    client.once("data", () => onData(client, server, serverSocket));
  });
}
function busy(ms) { const end = performance.now() + ms; while (performance.now() < end) {} }
const TASK = process.argv[2] || "none";
const { port1, port2 } = new (require("worker_threads").MessageChannel)();
port2.on("message", () => {});
pair((client, server, serverSocket) => {
  let received = false;
  serverSocket.on("data", () => (received = true));
  setImmediate(() => {
    client.write("x");
    if (TASK === "port") port1.postMessage(1);
    if (TASK === "stat") { require("fs").stat(".", () => {}); busy(2); }
    setImmediate(() => {
      console.log(received ? "after the poll" : "before the poll");
      port1.close(); client.destroy(); serverSocket.destroy(); server.close();
    });
  });
});
