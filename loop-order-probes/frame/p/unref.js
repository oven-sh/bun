const { busy, pair } = require('./pair'); const order = [];
process.on("exit", () => console.log(order.join(",")));
pair((client, server, serverSocket) => {
  setTimeout(() => order.push("timeout"), 1).unref();
  busy(5);
  client.unref(); serverSocket.unref(); server.unref();
  order.push("unref");
});
