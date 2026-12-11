// A server of a cluster worker with a block list closes a peer that the list names, and takes a peer that it does not name.
import cluster from "node:cluster";
import net from "node:net";

if (cluster.isPrimary) {
  const worker = cluster.fork();
  const ports = [];
  worker.on("message", events => {
    console.log(JSON.stringify(events));
    worker.disconnect();
  });
  cluster.on("listening", (_worker, { port }) => {
    ports.push(port);
    if (ports.length < 2) return;
    let open = ports.length;
    for (const port of ports) {
      const client = net.connect(port, "127.0.0.1").resume();
      client.on("error", () => {});
      client.on("close", () => {
        if (--open === 0) worker.send("report");
      });
    }
  });
  cluster.on("exit", () => console.log("the worker left"));
} else {
  const events = [];
  const serve = (name, blocked) => {
    const blockList = new net.BlockList();
    blockList.addAddress(blocked);
    const server = net.createServer({ blockList }, socket => {
      events.push([name, "connection", socket.remoteAddress, socket.remoteFamily]);
      socket.end();
    });
    server.on("drop", () => events.push([name, "drop"]));
    return server;
  };
  const first = serve("named", "127.0.0.1");
  const second = serve("not named", "127.0.0.2");
  first.listen(0, "127.0.0.1", () => second.listen(0, "127.0.0.1"));
  process.on("message", () => first.close(() => second.close(() => process.send(events.sort()))));
}
