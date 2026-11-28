// I/O callback unrefs the last handle and queues a ref'd immediate and an unref'd immediate
const { busy, pair } = require('./pair'); const order = [];
process.on("exit", () => console.log(order.join(",")));
pair((client, server, serverSocket) => {
  setImmediate(() => order.push("immediate"));
  setImmediate(() => order.push("unref-immediate")).unref();
  setTimeout(() => order.push("unref-timeout"), 1).unref();
  busy(5);
  client.unref(); serverSocket.unref(); server.unref();
  order.push("unref");
});
